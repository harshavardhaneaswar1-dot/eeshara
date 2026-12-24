package expo.modules.torrentdownloader

import android.Manifest
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.Locale
import org.libtorrent4j.Priority
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo

/** Keeps torrent staging data private and publishes completed files to shared device folders. */
internal class TorrentFileStorage(private val contextProvider: () -> Context) {
  private val context: Context get() = contextProvider()

  companion object {
    private const val SHARED_FOLDER = "Eeshara"
  }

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

  private fun sanitizeDisplayName(displayName: String): String {
    return displayName.substringAfterLast('/').substringAfterLast('\\')
      .replace("/", "_")
      .replace("\"", "_")
      .replace(":", "_")
      .replace("*", "_")
      .replace("?", "_")
      .replace("<", "_")
      .replace(">", "_")
      .replace("|", "_")
      .ifBlank { "Eeshara download" }
  }

  /**
   * Publish a completed media file through Android MediaStore. Audio, video and
   * images are indexed by their standard collections; other files go to Downloads.
   * Android 9 falls back to writing directly to the public folders with a media scan.
   */
  fun publishMediaFile(source: File, displayName: String): String {
    if (!source.isFile || source.length() <= 0L) {
      throw IllegalArgumentException("Completed media file is missing or empty")
    }
    val cleanName = sanitizeDisplayName(displayName)
    val mime = TorrentFilePolicy.mimeForName(cleanName)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return publishLegacyMediaFile(source, cleanName, mime)
    }
    return publishMediaStoreFile(source, cleanName, mime)
  }

  private fun publishMediaStoreFile(source: File, cleanName: String, mime: String): String {
    val (collection, folder) = when {
      mime.startsWith("audio/") -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI to "Music/$SHARED_FOLDER"
      mime.startsWith("video/") -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI to "Movies/$SHARED_FOLDER"
      mime.startsWith("image/") -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI to "Pictures/$SHARED_FOLDER"
      else -> MediaStore.Downloads.EXTERNAL_CONTENT_URI to "Download/$SHARED_FOLDER"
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

  @Suppress("DEPRECATION")
  private fun publishLegacyMediaFile(source: File, cleanName: String, mime: String): String {
    if (context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
      throw IllegalStateException("Storage permission is required to copy files to shared folders on Android 9")
    }
    val baseDir = when {
      mime.startsWith("audio/") -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC)
      mime.startsWith("video/") -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
      mime.startsWith("image/") -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
      else -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    }
    val dir = File(baseDir, SHARED_FOLDER)
    if (!dir.exists() && !dir.mkdirs()) {
      throw IllegalStateException("Could not create shared folder $SHARED_FOLDER")
    }
    val target = uniqueFile(dir, cleanName)
    try {
      FileInputStream(source).use { input ->
        FileOutputStream(target).use { output -> input.copyTo(output) }
      }
    } catch (error: Throwable) {
      try { target.delete() } catch (_: Throwable) {}
      throw error
    }
    try {
      MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf(mime), null)
    } catch (_: Throwable) {}
    return Uri.fromFile(target).toString()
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

  /** Remove a copy that Eeshara published to shared storage. */
  fun deletePublishedUri(uriString: String) {
    try {
      val uri = Uri.parse(uriString)
      when (uri.scheme?.lowercase(Locale.US)) {
        "content" -> {
          try { context.contentResolver.delete(uri, null, null) } catch (_: Throwable) {}
        }
        "file" -> deleteLegacyPublicFile(uri.path ?: return)
        null -> deleteLegacyPublicFile(uriString)
        else -> {}
      }
    } catch (_: Throwable) {}
  }

  @Suppress("DEPRECATION")
  private fun deleteLegacyPublicFile(path: String) {
    try {
      val target = File(path).canonicalFile
      val roots = listOf(
        Environment.DIRECTORY_MUSIC,
        Environment.DIRECTORY_MOVIES,
        Environment.DIRECTORY_PICTURES,
        Environment.DIRECTORY_DOWNLOADS,
      ).map { File(Environment.getExternalStoragePublicDirectory(it), SHARED_FOLDER).canonicalFile }
      val insideSharedFolder = roots.any { target.path.startsWith(it.path + File.separator) }
      if (insideSharedFolder && target.isFile && target.delete()) {
        try {
          MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), null, null)
        } catch (_: Throwable) {}
      }
    } catch (_: Throwable) {}
  }

  fun exportAll(task: TaskState, handle: TorrentHandle): Boolean {
    if (task.files.isEmpty()) updateFiles(task, handle)
    var changed = false
    for (file in task.files) {
      if (!file.selected) continue
      if (task.fileExports[file.index] == null) {
        if (isTorrentFileComplete(handle, file)) {
          if (exportCompletedFile(task, handle, file.index)) changed = true
        }
      } else if (task.filePublicUris[file.index] == null) {
        if (retryPublish(task, file.index)) changed = true
      }
    }
    return changed
  }

  fun exportCompletedFile(task: TaskState, handle: TorrentHandle, index: Int): Boolean {
    if (task.fileExports[index] != null) {
      return if (task.filePublicUris[index] == null) retryPublish(task, index) else false
    }
    val fileState = task.files.firstOrNull { it.index == index } ?: run {
      updateFiles(task, handle)
      task.files.firstOrNull { it.index == index }
    } ?: return false
    if (!fileState.selected) return false

    val source = resolveSourceFile(task, handle, fileState) ?: return false
    if (!source.exists() || source.length() <= 0L) return false
    if (!isTorrentFileComplete(handle, fileState)) return false

    val target: File
    try {
      val category = TorrentFilePolicy.categoryFor(fileState.name)
      target = uniqueFile(privateDownloadRoot(category), fileState.name.ifBlank { "download-$index" })
      if (source.canonicalFile != target.canonicalFile) copyFile(source, target)
    } catch (error: Throwable) {
      throw IllegalStateException("Could not save completed torrent file inside Eeshara: ${error.message}", error)
    }

    // Keep the private copy immediately so playback and the library work even if the
    // shared copy cannot be written yet; publishing is retried with backoff.
    task.fileExports[index] = target.absolutePath
    attemptPublish(task, index, target, fileState.name)
    return true
  }

  private fun retryPublish(task: TaskState, index: Int): Boolean {
    val path = task.fileExports[index] ?: return false
    val retryAt = task.filePublishRetryAt[index] ?: 0L
    if (System.currentTimeMillis() < retryAt) return false
    val target = File(path)
    if (!target.isFile || target.length() <= 0L) return false
    val name = task.files.firstOrNull { it.index == index }?.name ?: target.name
    return attemptPublish(task, index, target, name)
  }

  private fun attemptPublish(task: TaskState, index: Int, source: File, displayName: String): Boolean {
    return try {
      val uri = publishMediaFile(source, displayName)
      val previousUri = task.filePublicUris.put(index, uri)
      val previousError = task.filePublishErrors.remove(index)
      task.filePublishAttempts.remove(index)
      task.filePublishRetryAt.remove(index)
      previousUri != uri || previousError != null
    } catch (error: Throwable) {
      val attempts = (task.filePublishAttempts[index] ?: 0) + 1
      task.filePublishAttempts[index] = attempts
      val delay = minOf(60_000L, 2_000L * (1L shl minOf(attempts - 1, 5)))
      task.filePublishRetryAt[index] = System.currentTimeMillis() + delay
      val message = error.message?.takeIf { it.isNotBlank() } ?: error.javaClass.simpleName
      val previousError = task.filePublishErrors.put(index, message)
      previousError != message || attempts == 1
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
    return isTorrentFileComplete(handle, file)
  }

  private fun isTorrentFileComplete(handle: TorrentHandle, file: FileState): Boolean {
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
