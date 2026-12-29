package expo.modules.torrentdownloader

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import org.libtorrent4j.AlertListener
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo
import org.libtorrent4j.swig.torrent_flags_t
import org.libtorrent4j.alerts.AddTorrentAlert
import org.libtorrent4j.alerts.Alert
import org.libtorrent4j.alerts.AlertType
import org.libtorrent4j.alerts.FileCompletedAlert
import org.libtorrent4j.alerts.MetadataReceivedAlert
import org.libtorrent4j.alerts.StateChangedAlert
import org.libtorrent4j.alerts.TorrentErrorAlert
import org.libtorrent4j.alerts.TorrentFinishedAlert

class TorrentDownloaderModule : Module() {
  private val executor = Executors.newSingleThreadScheduledExecutor()
  private var session: SessionManager? = null
  private var ticker: ScheduledFuture<*>? = null
  private val tasks = ConcurrentHashMap<String, TaskState>()
  @Volatile private var lastSnapshot: String = ""

  override fun definition() = ModuleDefinition {
    Name("TorrentDownloader")
    Events("onTorrentUpdate")

    AsyncFunction("startMagnet") { magnet: String ->
      startMagnet(magnet)
    }

    AsyncFunction("list") {
      ensureSession()
      tasks.values.map { it.toMap() }.sortedByDescending { (it["addedAt"] as? Number)?.toLong() ?: 0L }
    }

    AsyncFunction("pause") { id: String ->
      withHandle(id) { it.pause() }
      updateTask(id)
      true
    }

    AsyncFunction("resume") { id: String ->
      withHandle(id) { it.resume() }
      updateTask(id)
      true
    }

    AsyncFunction("remove") { id: String, deleteFiles: Boolean ->
      removeTask(id, deleteFiles)
      true
    }

    AsyncFunction("getFiles") { id: String ->
      getFiles(id)
    }

    AsyncFunction("setFilePriorities") { id: String, indexes: List<Int> ->
      setFilePriorities(id, indexes.map { it })
      true
    }

    OnDestroy {
      try { ticker?.cancel(true) } catch (_: Throwable) {}
      try { session?.stop() } catch (_: Throwable) {}
      session = null
    }
  }

  private fun context(): Context {
    return appContext.reactContext ?: throw CodedException("NO_CONTEXT", "Android context unavailable", null)
  }

  private fun stagingRoot(): File {
    val dir = File(context().filesDir, "torrents")
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun publicRoot(category: String): File {
    val downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    val dir = File(File(downloads, "eeshara"), category)
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun ensureSession() {
    if (session != null) return
    val sm = SessionManager()
    sm.addListener(object : AlertListener {
      override fun types(): IntArray? = null
      override fun alert(alert: Alert<*>) {
        try { handleAlert(alert) } catch (_: Throwable) {}
      }
    })
    sm.start()
    try { sm.startDht() } catch (_: Throwable) {}
    session = sm
    ticker = executor.scheduleAtFixedRate({
      try { tick() } catch (_: Throwable) {}
    }, 1, 1, TimeUnit.SECONDS)
  }

  private fun startMagnet(raw: String): Map<String, Any?> {
    val magnet = raw.trim()
    if (!magnet.startsWith("magnet:?xt=urn:btih:", ignoreCase = true)) {
      throw CodedException("INVALID_MAGNET", "Enter a valid magnet link", null)
    }
    ensureSession()
    val sm = session ?: throw CodedException("NO_SESSION", "Torrent session unavailable", null)

    val existing = tasks.values.firstOrNull { it.magnet == magnet }
    if (existing != null) return existing.toMap()

    val id = UUID.randomUUID().toString()
    val saveDir = File(stagingRoot(), id)
    if (!saveDir.exists()) saveDir.mkdirs()
    val task = TaskState(
      id = id,
      magnet = magnet,
      name = "Fetching metadata…",
      savePath = saveDir.absolutePath,
      addedAt = System.currentTimeMillis(),
      state = "metadata",
      infoHash = parseInfoHash(magnet),
    )
    tasks[id] = task

    try {
      // Let libtorrent fetch magnet metadata, then force-stop the torrent
      // before it can enter the data-transfer state. The UI applies file
      // priorities after the user presses Submit, and only then resumes it.
      sm.download(magnet, saveDir, TorrentFlags.STOP_WHEN_READY)
    } catch (e: Throwable) {
      tasks.remove(id)
      throw CodedException("ADD_FAILED", e.message ?: "Could not start download", e)
    }
    emitSnapshot(force = true)
    return task.toMap()
  }

  private fun parseInfoHash(magnet: String): String? {
    return try {
      val m = Regex("[?&]xt=urn:btih:([a-zA-Z0-9]+)").find(magnet) ?: return null
      val raw = m.groupValues[1]
      if (raw.length == 40) raw.lowercase(Locale.US) else null
    } catch (_: Throwable) {
      null
    }
  }

  private fun handleAlert(alert: Alert<*>) {
    when (alert.type()) {
      AlertType.ADD_TORRENT -> {
        val a = alert as AddTorrentAlert
        val handle = a.handle()
        bindHandle(handle)
      }
      AlertType.METADATA_RECEIVED -> {
        val a = alert as MetadataReceivedAlert
        bindHandle(a.handle())
        val task = taskFor(a.handle()) ?: return
        task.name = safeName(a.handle())
        task.state = mapState(a.handle())
        updateFiles(task, a.handle())
        emitSnapshot(force = true)
      }
      AlertType.STATE_CHANGED -> {
        val a = alert as StateChangedAlert
        val task = taskFor(a.handle()) ?: return
        task.state = mapState(a.handle())
        emitSnapshot()
      }
      AlertType.FILE_COMPLETED -> {
        val a = alert as FileCompletedAlert
        val task = taskFor(a.handle()) ?: return
        exportCompletedFile(task, a.handle(), a.index())
        emitSnapshot()
      }
      AlertType.TORRENT_FINISHED -> {
        val a = alert as TorrentFinishedAlert
        val task = taskFor(a.handle()) ?: return
        exportAll(task, a.handle())
        task.state = "finished"
        task.progress = 1.0
        updateTask(task.id)
        emitSnapshot(force = true)
      }
      AlertType.TORRENT_ERROR -> {
        val a = alert as TorrentErrorAlert
        val task = taskFor(a.handle()) ?: return
        task.state = "error"
        task.error = a.error().getMessage() ?: "Download error"
        emitSnapshot(force = true)
      }
      else -> {}
    }
  }

  private fun bindHandle(handle: TorrentHandle) {
    val infoHash: String? = try { handle.infoHash().toString().lowercase(Locale.US) } catch (_: Throwable) { null }
    val name = safeName(handle)
    val match = tasks.values.firstOrNull { t ->
      t.handle === handle ||
        (infoHash != null && t.infoHash == infoHash) ||
        (infoHash == null && t.infoHash == null && t.state == "metadata")
    } ?: return
    match.handle = handle
    if (infoHash != null) match.infoHash = infoHash
    if (match.name == "Fetching metadata…" || match.name.isBlank()) match.name = name
    if (handle.torrentFile() != null) updateFiles(match, handle)
  }

  private fun taskFor(handle: TorrentHandle): TaskState? {
    val hash: String? = try { handle.infoHash().toString().lowercase(Locale.US) } catch (_: Throwable) { null }
    return tasks.values.firstOrNull { it.handle === handle || (hash != null && it.infoHash == hash) }
  }

  private fun safeName(handle: TorrentHandle): String {
    return try {
      val n: String? = handle.getName()
      if (n.isNullOrBlank()) "Torrent" else n
    } catch (_: Throwable) {
      "Torrent"
    }
  }

  private fun mapState(handle: TorrentHandle): String {
    return try {
      val status = handle.status()
      val paused = status.flags().and_(TorrentFlags.PAUSED).non_zero()
      if (paused) return "paused"
      val s = status.state().name.lowercase(Locale.US)
      when {
        s.contains("seeding") || s.contains("finished") -> "finished"
        s.contains("metadata") -> "metadata"
        s.contains("checking") -> "checking"
        s.contains("allocating") -> "downloading"
        s.contains("downloading") -> "downloading"
        else -> "downloading"
      }
    } catch (_: Throwable) {
      "downloading"
    }
  }

  private fun tick() {
    ensureSession()
    var changed = false
    for (task in tasks.values) {
      val handle = task.handle ?: continue
      try {
        val status = handle.status()
        val progress = status.progress().toDouble().coerceIn(0.0, 1.0)
        val rate = status.downloadRate().toLong()
        val peers = status.numPeers()
        val state = mapState(handle)
        if (task.progress != progress || task.downloadRate != rate || task.peers != peers || task.state != state) {
          task.progress = progress
          task.downloadRate = rate
          task.peers = peers
          task.state = state
          task.totalDone = status.totalDone()
          task.totalWanted = status.totalWanted()
          changed = true
        }
        if (state == "downloading" || state == "finished") exportAll(task, handle)
      } catch (_: Throwable) {}
    }
    if (changed) emitSnapshot()
  }

  private fun updateFiles(task: TaskState, handle: TorrentHandle) {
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

  private fun getFiles(id: String): List<Map<String, Any?>> {
    val task = tasks[id] ?: return emptyList()
    val handle = task.handle
    if (handle != null && task.files.isEmpty()) updateFiles(task, handle)
    if (handle != null) {
      // refresh selection state
      for (f in task.files) {
        try { f.selected = handle.filePriority(f.index) != Priority.IGNORE } catch (_: Throwable) {}
      }
    }
    return task.files.map { it.toMap(task.fileExports[it.index], isFileDone(task, it)) }
  }

  private fun isFileDone(task: TaskState, file: FileState): Boolean {
    if (task.fileExports[file.index] != null) return true
    val handle = task.handle ?: return false
    return try {
      val progress = handle.fileProgress()
      if (file.index < progress.size) progress[file.index] >= file.size else false
    } catch (_: Throwable) {
      false
    }
  }

  private fun setFilePriorities(id: String, selectedIndexes: List<Int>) {
    val task = tasks[id] ?: throw CodedException("NOT_FOUND", "Download not found", null)
    val handle = task.handle ?: throw CodedException("NOT_READY", "Metadata not ready yet", null)
    val selected = selectedIndexes.toSet()
    val ti = handle.torrentFile() ?: throw CodedException("NOT_READY", "Metadata not ready yet", null)
    val count = ti.numFiles()
    for (i in 0 until count) {
      try {
        handle.filePriority(i, if (selected.contains(i)) Priority.DEFAULT else Priority.IGNORE)
      } catch (_: Throwable) {}
    }
    for (f in task.files) f.selected = selected.contains(f.index)
    updateTask(id)
    emitSnapshot(force = true)
  }

  private fun withHandle(id: String, block: (TorrentHandle) -> Unit) {
    val task = tasks[id] ?: throw CodedException("NOT_FOUND", "Download not found", null)
    val handle = task.handle ?: throw CodedException("NOT_READY", "Download not ready yet", null)
    block(handle)
  }

  private fun removeTask(id: String, deleteFiles: Boolean) {
    val task = tasks.remove(id) ?: return
    val handle = task.handle
    try {
      val sm = session
      if (sm != null && handle != null && handle.isValid()) {
        sm.remove(handle)
      }
    } catch (_: Throwable) {}
    if (deleteFiles) {
      try { File(task.savePath).deleteRecursively() } catch (_: Throwable) {}
      // delete exported public files
      for (f in task.files) {
        val p = task.fileExports[f.index] ?: continue
        deleteExportedPath(p)
      }
    }
    emitSnapshot(force = true)
  }

  private fun deleteExportedPath(path: String) {
    try {
      if (path.startsWith("content://")) {
        context().contentResolver.delete(Uri.parse(path), null, null)
      } else {
        val file = File(path)
        if (file.exists()) file.delete()
      }
    } catch (_: Throwable) {}
  }

  private fun exportAll(task: TaskState, handle: TorrentHandle) {
    val files = task.files
    if (files.isEmpty()) updateFiles(task, handle)
    for (f in task.files) {
      if (!f.selected) continue
      if ((task.fileExports[f.index]) != null) continue
      if (isFileDone(task, f)) exportCompletedFile(task, handle, f.index)
    }
  }

  private fun exportCompletedFile(task: TaskState, handle: TorrentHandle, index: Int) {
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

    val category = categoryFor(fileState.name)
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
      val base = File(task.savePath)
      val candidate = File(base, rel)
      if (candidate.exists()) return candidate
      // sometimes libtorrent uses the torrent name as root
      val alt = File(base, fileState.name)
      if (alt.exists()) return alt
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
      val mime = mimeForName(displayName)
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, displayName)
        put(MediaStore.Downloads.MIME_TYPE, mime)
        put(MediaStore.Downloads.RELATIVE_PATH, "Download/eeshara/$category")
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val resolver = context().contentResolver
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
      MediaScannerConnection.scanFile(context(), arrayOf(path), null, null)
    } catch (_: Throwable) {}
  }

  private fun categoryFor(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
    return when (ext) {
      "mp4", "mkv", "avi", "mov", "webm", "m4v", "flv", "ts", "3gp", "wmv" -> "videos"
      "mp3", "m4a", "flac", "wav", "ogg", "aac", "opus", "wma", "aiff" -> "songs"
      else -> "files"
    }
  }

  private fun mimeForName(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
    return when (ext) {
      "mp4", "m4v" -> "video/mp4"
      "mkv" -> "video/x-matroska"
      "webm" -> "video/webm"
      "mov" -> "video/quicktime"
      "avi" -> "video/x-msvideo"
      "mp3" -> "audio/mpeg"
      "m4a", "aac" -> "audio/mp4"
      "flac" -> "audio/flac"
      "wav" -> "audio/wav"
      "ogg", "opus" -> "audio/ogg"
      "pdf" -> "application/pdf"
      "zip" -> "application/zip"
      "txt" -> "text/plain"
      "jpg", "jpeg" -> "image/jpeg"
      "png" -> "image/png"
      else -> "application/octet-stream"
    }
  }

  private fun updateTask(id: String) {
    val task = tasks[id] ?: return
    val handle = task.handle ?: return
    try {
      val status = handle.status()
      task.progress = status.progress().toDouble().coerceIn(0.0, 1.0)
      task.downloadRate = status.downloadRate().toLong()
      task.peers = status.numPeers()
      task.totalDone = status.totalDone()
      task.totalWanted = status.totalWanted()
      task.state = mapState(handle)
      task.name = safeName(handle)
    } catch (_: Throwable) {}
  }

  private fun emitSnapshot(force: Boolean = false) {
    val payload = tasks.values.map { it.toMap() }.sortedByDescending { (it["addedAt"] as? Number)?.toLong() ?: 0L }
    val sig = payload.joinToString("|") { t ->
      "${t["id"]}:${t["state"]}:${t["progress"]}:${t["downloadRate"]}:${t["peers"]}:${t["name"]}:${t["error"]}"
    }
    if (!force && sig == lastSnapshot) return
    lastSnapshot = sig
    try {
      sendEvent("onTorrentUpdate", mapOf("tasks" to payload))
    } catch (_: Throwable) {}
  }
}

data class FileState(
  val index: Int,
  val name: String,
  val path: String,
  val size: Long,
  var selected: Boolean = true,
) {
  fun toMap(exportedPath: String?, done: Boolean): Map<String, Any?> {
    return mapOf(
      "index" to index,
      "name" to name,
      "path" to path,
      "size" to size,
      "selected" to selected,
      "done" to done,
      "exportedPath" to exportedPath,
    )
  }
}

data class TaskState(
  val id: String,
  val magnet: String,
  var name: String,
  val savePath: String,
  val addedAt: Long,
  var state: String,
  var progress: Double = 0.0,
  var downloadRate: Long = 0L,
  var peers: Int = 0,
  var totalDone: Long = 0L,
  var totalWanted: Long = 0L,
  var error: String? = null,
  var infoHash: String? = null,
  @Volatile var handle: TorrentHandle? = null,
  var files: List<FileState> = emptyList(),
  val fileExports: MutableMap<Int, String> = ConcurrentHashMap(),
) {
  fun toMap(): Map<String, Any?> {
    val exported = fileExports.toMap()
    val fileMaps = files.map { it.toMap(exported[it.index], exported[it.index] != null) }
    val doneCount = files.count { exported[it.index] != null }
    return mapOf(
      "id" to id,
      "magnet" to magnet,
      "name" to name,
      "savePath" to savePath,
      "addedAt" to addedAt,
      "state" to state,
      "progress" to progress,
      "downloadRate" to downloadRate,
      "peers" to peers,
      "totalDone" to totalDone,
      "totalWanted" to totalWanted,
      "error" to error,
      "infoHash" to infoHash,
      "hasMetadata" to files.isNotEmpty(),
      "filesCount" to files.size,
      "completedFilesCount" to doneCount,
      "files" to fileMaps,
    )
  }
}
