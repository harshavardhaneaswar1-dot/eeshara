package expo.modules.torrentdownloader

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.Priority
import org.libtorrent4j.TorrentInfo

/** Owns staging files, export destinations, and Android MediaStore interactions. */
internal class TorrentFileStorage(private val contextProvider: () -> Context) {
  private val context: Context get() = contextProvider()

  fun stagingRoot(): File {
    val dir = File(context.filesDir, "torrents")
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun publicRoot(category: String): File {
    val downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    val dir = File(File(downloads, "eeshara"), category)
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  fun deleteExportedPath(path: String) {
    try {
      if (path.startsWith("content://")) {
        context.contentResolver.delete(Uri.parse(path), null, null)
      } else {
        val file = File(path)
        if (file.exists()) file.delete()
      }
    } catch (_: Throwable) {}
  }

  fun exportAll(task: TaskState, handle: TorrentHandle) {
    val files = task.files
    if (files.isEmpty()) updateFiles(task, handle)
    for (f in task.files) {
      if (!f.selected) continue
      if ((task.fileExports[f.index]) != null) continue
      if (isFileDone(task, f)) exportCompletedFile(task, handle, f.index)
    }
  }

  fun exportCompletedFile(task: TaskState, handle: TorrentHandle, index: Int) {
    if ((task.fileExports[index]) != null) return
    val fileState = task.files.firstOrNull { it.index == index } ?: run {
      updateFiles(task, handle)
      task.files.firstOrNull { it.index == index }
    } ?: return
    if (!fileState.selected) return

    val source = resolveSourceFile(task, handle, fileState) ?: return
    if (!source.exists() || source.length() <= 0L) return
    // only export when complete
    val done = try {
      val progress = handle.fileProgress()
      index < progress.size && progress[index] >= fileState.size
    } catch (_: Throwable) { false }
    if (!done) return

    val category = TorrentFilePolicy.categoryFor(fileState.name)
    val displayName = fileState.name.ifBlank { "download-$index" }

    val exportedPath = if (hasAllFilesAccess()) {
      exportToPublicFolder(source, displayName, category)
    } else {
      exportViaMediaStore(source, displayName, category)
    }

    if (exportedPath != null) {
      task.fileExports[index] = exportedPath
      // remove staged source copy after successful export when using MediaStore copy
      if (exportedPath.startsWith("content://")) {
        try { source.delete() } catch (_: Throwable) {}
      } else if (exportedPath != source.absolutePath) {
        // moved; nothing to do
      }
      scanFile(exportedPath)
    }
  }

  private fun resolveSourceFile(task: TaskState, handle: TorrentHandle, fileState: FileState): File? {
    return try {
      val ti = handle.torrentFile() ?: return null
      val rel = ti.files().filePath(fileState.index)
      val base = File(task.savePath).canonicalFile
      val rootPrefix = base.path.trimEnd(File.separatorChar) + File.separator
      fun containedFile(relativePath: String): File? {
        if (relativePath.isBlank()) return null
        val resolved = File(base, relativePath).canonicalFile
        // Torrent metadata is untrusted: reject absolute paths, traversal, and
        // symlinks that resolve outside the task's private staging directory.
        if (!resolved.path.startsWith(rootPrefix)) return null
        return resolved.takeIf { it.isFile }
      }
      containedFile(rel)?.let { return it }
      // Some libtorrent layouts include the torrent name as a root directory.
      containedFile(fileState.name)?.let { return it }
      null
    } catch (_: Throwable) {
      null
    }
  }

  private fun hasAllFilesAccess(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      true
    }
  }

  private fun exportToPublicFolder(source: File, displayName: String, category: String): String? {
    return try {
      val dir = publicRoot(category)
      val target = uniqueFile(dir, displayName)
      if (source.absolutePath == target.absolutePath) return target.absolutePath
      val moved = try { source.renameTo(target) } catch (_: Throwable) { false }
      if (!moved) {
        copyFile(source, target)
        try { source.delete() } catch (_: Throwable) {}
      }
      target.absolutePath
    } catch (_: Throwable) {
      null
    }
  }

  private fun exportViaMediaStore(source: File, displayName: String, category: String): String? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return exportToPublicFolder(source, displayName, category)
    }
    return try {
      val mime = TorrentFilePolicy.mimeForName(displayName)
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, displayName)
        put(MediaStore.Downloads.MIME_TYPE, mime)
        put(MediaStore.Downloads.RELATIVE_PATH, "Download/eeshara/$category")
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val resolver = context.contentResolver
      val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return null
      resolver.openOutputStream(uri)?.use { out ->
        FileInputStream(source).use { input -> input.copyTo(out) }
      } ?: run {
        resolver.delete(uri, null, null)
        return null
      }
      val done = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
      resolver.update(uri, done, null, null)
      uri.toString()
    } catch (_: Throwable) {
      // fallback to direct path attempt
      exportToPublicFolder(source, displayName, category)
    }
  }

  private fun uniqueFile(dir: File, name: String): File {
    val dot = name.lastIndexOf('.')
    val base = if (dot > 0) name.substring(0, dot) else name
    val ext = if (dot > 0) name.substring(dot) else ""
    var candidate = File(dir, name)
    var n = 1
    while (candidate.exists()) {
      candidate = File(dir, "$base ($n)$ext")
      n++
    }
    return candidate
  }

  private fun copyFile(source: File, target: File) {
    FileInputStream(source).use { input ->
      FileOutputStream(target).use { out -> input.copyTo(out) }
    }
  }

  private fun scanFile(path: String) {
    try {
      if (path.startsWith("content://")) return
      MediaScannerConnection.scanFile(context, arrayOf(path), null, null)
    } catch (_: Throwable) {}
  }

  fun updateFiles(task: TaskState, handle: TorrentHandle) {
    try {
      val ti: TorrentInfo = handle.torrentFile() ?: return
      val count = ti.numFiles()
      val files = ArrayList<FileState>(count)
      for (i in 0 until count) {
        val path = ti.files().filePath(i)
        val name = path.substringAfterLast('/').substringAfterLast('\\')
        val size = ti.files().fileSize(i)
        val selected = try {
          val p = handle.filePriority(i)
          p != Priority.IGNORE
        } catch (_: Throwable) { true }
        files.add(FileState(index = i, name = name, path = path, size = size, selected = selected))
      }
      task.files = files
      task.name = safeName(handle)
      task.totalWanted = try { handle.status().totalWanted() } catch (_: Throwable) { files.sumOf { it.size } }
    } catch (_: Throwable) {
      // metadata not ready yet
    }
  }

  fun isFileDone(task: TaskState, file: FileState): Boolean {
    if (task.fileExports[file.index] != null) return true
    val handle = task.handle ?: return false
    return try {
      val progress = handle.fileProgress()
      if (file.index < progress.size) progress[file.index] >= file.size else false
    } catch (_: Throwable) {
      false
    }
  }

  private fun safeName(handle: TorrentHandle): String {
    return try {
      val n: String? = handle.getName()
      if (n.isNullOrBlank()) "Torrent" else n
    } catch (_: Throwable) {
      "Torrent"
    }
  }
}
