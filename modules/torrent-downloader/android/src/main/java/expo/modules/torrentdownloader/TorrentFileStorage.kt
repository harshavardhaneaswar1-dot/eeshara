package expo.modules.torrentdownloader

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import org.libtorrent4j.Priority
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo

/** Keeps torrent staging data private and publishes completed audio to shared Music storage. */
internal class TorrentFileStorage(private val contextProvider: () -> Context) {
  private val context: Context get() = contextProvider()

  fun stagingRoot(): File {
    val dir = File(File(File(context.filesDir, "downloads"), "torrents"), ".staging")
    if (!dir.exists() && !dir.mkdirs()) {
      throw IllegalStateException("Could not create private torrent storage")
    }
    return dir
  }

  private fun privateDownloadRoot(category: String): File {
    val dir = File(File(File(context.filesDir, "downloads"), "torrents"), category)
    if (!dir.exists() && !dir.mkdirs()) {
      throw IllegalStateException("Could not create private torrent download folder")
    }
    return dir
  }

  /**
   * Publish a completed media file through Android MediaStore. Audio, video and
   * images are indexed by their standard collections; other files go to Downloads.
   */
  fun publishMediaFile(source: File, displayName: String): String {
    if (!source.isFile || source.length() <= 0L) {
      throw IllegalArgumentException("Completed media file is missing or empty")
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      throw IllegalStateException("Shared media publishing requires Android 10 or newer")
    }
    val cleanName = displayName.substringAfterLast('/').substringAfterLast('\\')
      .replace("/", "_")
      .replace("\\", "_")
      .replace(":", "_")
      .replace("*", "_")
      .replace("?", "_")
      .replace("\\"", "_")
      .replace("<", "_")
      .replace(">", "_")
      .replace("|", "_")
      .ifBlank { "Eeshara download" }
    val mime = TorrentFilePolicy.mimeForName(cleanName)
    val (collection, folder) = when {
      mime.startsWith("audio/") -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI to "Music/Eeshara"
      mime.startsWith("video/") -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI to "Movies/Eeshara"
      mime.startsWith("image/") -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI to "Pictures/Eeshara"
      else -> MediaStore.Downloads.EXTERNAL_CONTENT_URI to "Download/Eeshara"
    }
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, cleanName)
      put(MediaStore.MediaColumns.MIME_TYPE, mime)
      put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val uri: Uri = resolver.insert(collection, values)
      ?: throw IllegalStateException("Could not create shared media entry")
    try {
      resolver.openOutputStream(uri, "w")?.use { output ->
        FileInputStream(source).use { input -> input.copyTo(output) }
      } ?: throw IllegalStateException("Could not open shared media output")
      val ready = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
      resolver.update(uri, ready, null, null)
      return uri.toString()
    } catch (error: Throwable) {
      try { resolver.delete(uri, null, null) } catch (_: Throwable) {}
      throw error
    }
  }

  fun deleteExportedPath(path: String) {
    try {
      val file = File(path).canonicalFile
      val root = File(context.filesDir, "downloads").canonicalFile
      if (file.path.startsWith(root.path + File.separator) && file.isFile) {
        file.delete()
      }
    } catch (_: Throwable) {}
  }

  fun exportAll(task: TaskState, handle: TorrentHandle) {
    if (task.files.isEmpty()) updateFiles(task, handle)
    for (file in task.files) {
      if (!file.selected || task.fileExports[file.index] != null) continue
      if (isFileDone(task, file)) exportCompletedFile(task, handle, file.index)
    }
  }

  fun exportCompletedFile(task: TaskState, handle: TorrentHandle, index: Int) {
    if (task.fileExports[index] != null) return
    val fileState = task.files.firstOrNull { it.index == index } ?: run {
      updateFiles(task, handle)
      task.files.firstOrNull { it.index == index }
    } ?: return
    if (!fileState.selected) return

    val source = resolveSourceFile(task, handle, fileState) ?: return
    if (!source.exists() || source.length() <= 0L) return
    val done = try {
      val progress = handle.fileProgress()
      index < progress.size && progress[index] >= fileState.size
    } catch (_: Throwable) { false }
    if (!done) return

    try {
      val category = TorrentFilePolicy.categoryFor(fileState.name)
      val target = uniqueFile(privateDownloadRoot(category), fileState.name.ifBlank { "download-$index" })
      if (source.canonicalFile != target.canonicalFile) copyFile(source, target)
      if (category != "files") publishMediaFile(target, fileState.name)
      task.fileExports[index] = target.absolutePath
    } catch (error: Throwable) {
      throw IllegalStateException("Could not save completed torrent file inside Eeshara: ${error.message}", error)
    }
  }

  private fun resolveSourceFile(task: TaskState, handle: TorrentHandle, fileState: FileState): File? {
    return try {
      val ti = handle.torrentFile() ?: return null
      val relativePath = ti.files().filePath(fileState.index)
      val base = File(task.savePath).canonicalFile
      val rootPrefix = base.path.trimEnd(File.separatorChar) + File.separator
      fun containedFile(path: String): File? {
        if (path.isBlank()) return null
        val resolved = File(base, path).canonicalFile
        // Torrent metadata is untrusted: reject traversal and paths outside staging.
        if (!resolved.path.startsWith(rootPrefix)) return null
        return resolved.takeIf { it.isFile }
      }
      containedFile(relativePath)?.let { return it }
      // Some libtorrent layouts include the torrent name as a root directory.
      containedFile(fileState.name)?.let { return it }
      null
    } catch (_: Throwable) {
      null
    }
  }

  private fun uniqueFile(dir: File, name: String): File {
    val cleanName = name.substringAfterLast('/').substringAfterLast('\\')
      .replace(Regex("[\\\\/:*?\"<>|]"), "_")
      .ifBlank { "download" }
    val dot = cleanName.lastIndexOf('.')
    val base = if (dot > 0) cleanName.substring(0, dot) else cleanName
    val ext = if (dot > 0) cleanName.substring(dot) else ""
    var candidate = File(dir, cleanName)
    var number = 1
    while (candidate.exists()) {
      candidate = File(dir, "$base ($number)$ext")
      number++
    }
    return candidate
  }

  private fun copyFile(source: File, target: File) {
    FileInputStream(source).use { input ->
      FileOutputStream(target).use { output -> input.copyTo(output) }
    }
  }

  fun updateFiles(task: TaskState, handle: TorrentHandle) {
    try {
      val ti: TorrentInfo = handle.torrentFile() ?: return
      val count = ti.numFiles()
      val files = ArrayList<FileState>(count)
      for (index in 0 until count) {
        val path = ti.files().filePath(index)
        val name = path.substringAfterLast('/').substringAfterLast('\\')
        val size = ti.files().fileSize(index)
        val selected = try {
          handle.filePriority(index) != Priority.IGNORE
        } catch (_: Throwable) { true }
        files.add(FileState(index = index, name = name, path = path, size = size, selected = selected))
      }
      task.files = files
      task.name = safeName(handle)
      task.totalWanted = try { handle.status().totalWanted() } catch (_: Throwable) { files.sumOf { it.size } }
    } catch (_: Throwable) {
      // Metadata may not be ready yet; the next native update retries this.
    }
  }

  fun isFileDone(task: TaskState, file: FileState): Boolean {
    if (task.fileExports[file.index] != null) return true
    val handle = task.handle ?: return false
    return try {
      val progress = handle.fileProgress()
      file.index < progress.size && progress[file.index] >= file.size
    } catch (_: Throwable) {
      false
    }
  }

  private fun safeName(handle: TorrentHandle): String {
    return try {
      val name: String? = handle.getName()
      if (name.isNullOrBlank()) "Torrent" else name
    } catch (_: Throwable) {
      "Torrent"
    }
  }
}
