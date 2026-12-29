package expo.modules.torrentdownloader

import android.content.Context
import android.util.Log
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import org.libtorrent4j.AlertListener
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.Sha1Hash
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.TorrentHandle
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
  // Serialize native handle operations across alerts, ticker, and Expo async calls.
  private var session: SessionManager? = null
  private var ticker: ScheduledFuture<*>? = null
  private val tasks = ConcurrentHashMap<String, TaskState>()
  private val fileStorage by lazy { TorrentFileStorage { context() } }
  @Volatile private var lastSnapshot: String = ""

  override fun definition() = ModuleDefinition {
    Name("TorrentDownloader")
    Events("onTorrentUpdate")

    AsyncFunction("startMagnet") { magnet: String ->
      startMagnet(magnet)
    }

    AsyncFunction("publishMediaFile") { sourcePath: String, displayName: String ->
      fileStorage.publishMediaFile(File(android.net.Uri.parse(sourcePath).path ?: sourcePath), displayName)
    }

    AsyncFunction("deletePublishedMedia") { uri: String ->
      fileStorage.deletePublishedUri(uri)
      true
    }

    AsyncFunction("list") {
      ensureSession()
      tasks.values.map { it.toMap() }.sortedByDescending { (it["addedAt"] as? Number)?.toLong() ?: 0L }
    }

    AsyncFunction("consumeLastDiagnostic") {
      val preferences = context().getSharedPreferences("torrent_diagnostics", Context.MODE_PRIVATE)
      val value = preferences.getString("last_stage", null)
      preferences.edit().remove("last_stage").commit()
      value
    }

    AsyncFunction("pause") { id: String ->
      withHandle(id) { it.pause() }
      updateTask(id)
      true
    }

    AsyncFunction("resume") { id: String ->
      recordDiagnostic("resume.begin", id)
      withHandle(id) { handle ->
        Log.i("EesharaTorrent", "resume: handle valid=${handle.isValid()}")
        handle.resume()
      }
      recordDiagnostic("resume.complete", id)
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
      synchronized(this@TorrentDownloaderModule) {
        try { ticker?.cancel(true) } catch (_: Throwable) {}
        try { session?.stop() } catch (_: Throwable) {}
        session = null
      }
    }
  }

  private fun context(): Context {
    return appContext.reactContext ?: throw CodedException("NO_CONTEXT", "Android context unavailable", null)
  }

  @Synchronized
  private fun ensureSession() {
    if (session != null) return
    val sm = SessionManager()
    sm.addListener(object : AlertListener {
      override fun types(): IntArray? = null
      override fun alert(alert: Alert<*>) {
        try {
          handleAlert(alert)
        } catch (error: Throwable) {
          recordDiagnostic("alert.failure", "type=${alert.type()}; ${error.javaClass.simpleName}: ${error.message}")
          Log.e("EesharaTorrent", "Torrent alert handler failed", error)
        }
      }
    })
    sm.start()
    try { sm.startDht() } catch (error: Throwable) {
      recordDiagnostic("session.dht.failure", "${error.javaClass.simpleName}: ${error.message}")
    }
    session = sm
    ticker = executor.scheduleAtFixedRate({
      try {
        tick()
      } catch (error: Throwable) {
        recordDiagnostic("ticker.failure", "${error.javaClass.simpleName}: ${error.message}")
        Log.e("EesharaTorrent", "Torrent monitor tick failed", error)
      }
    }, 1, 1, TimeUnit.SECONDS)
  }

  @Synchronized
  private fun startMagnet(raw: String): Map<String, Any?> {
    val magnet = raw.trim()
    val query = magnet.substringAfter('?', "")
    val validHash = Regex(
      "(?:^|&)xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?:&|$)",
      RegexOption.IGNORE_CASE
    ).containsMatchIn(query)
    if (!magnet.startsWith("magnet:?", ignoreCase = true) || !validHash) {
      throw CodedException("INVALID_MAGNET", "Enter a valid magnet link with a 32-character base32 or 40-character hex info hash", null)
    }
    ensureSession()
    val sm = session ?: throw CodedException("NO_SESSION", "Torrent session unavailable", null)

    val existing = tasks.values.firstOrNull { it.magnet == magnet }
    if (existing != null) return existing.toMap()

    val id = UUID.randomUUID().toString()
    val saveDir = File(fileStorage.stagingRoot(), id)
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
      // priorities after the user confirms the selection, then resumes it.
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
      val m = Regex("(?:^|[?&])xt=urn:btih:([a-fA-F0-9]{40}|[A-Z2-7]{32})(?:&|$)").find(magnet) ?: return null
      val raw = m.groupValues[1]
      if (raw.length == 40) return raw.lowercase(Locale.US)
      val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
      val bytes = ByteArray(20)
      var buffer = 0
      var bits = 0
      var output = 0
      for (character in raw.uppercase(Locale.US)) {
        val value = alphabet.indexOf(character)
        if (value < 0) return null
        buffer = (buffer shl 5) or value
        bits += 5
        if (bits >= 8) {
          bits -= 8
          if (output >= bytes.size) return null
          bytes[output++] = ((buffer shr bits) and 0xff).toByte()
        }
      }
      if (output != 20) return null
      val hex = "0123456789abcdef"
      return buildString(40) {
        for (byte in bytes) {
          val value = byte.toInt() and 0xff
          append(hex[value ushr 4])
          append(hex[value and 0x0f])
        }
      }
    } catch (_: Throwable) {
      null
    }
  }

  @Synchronized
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
        fileStorage.updateFiles(task, a.handle())
        // Hold the torrent after metadata arrives so the user can choose files
        // before data transfer begins. Applying the selection resumes it.
        try { a.handle().pause() } catch (_: Throwable) {}
        task.state = "paused"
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
        fileStorage.exportCompletedFile(task, a.handle(), a.index())
        emitSnapshot()
      }
      AlertType.TORRENT_FINISHED -> {
        val a = alert as TorrentFinishedAlert
        val task = taskFor(a.handle()) ?: return
        fileStorage.exportAll(task, a.handle())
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

  @Synchronized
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
    if (handle.torrentFile() != null) fileStorage.updateFiles(match, handle)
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

  @Synchronized
  private fun tick() {
    ensureSession()
    var changed = false
    for (task in tasks.values) {
      val handle = currentHandle(task) ?: continue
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
        if (state == "downloading" || state == "finished") {
          if (fileStorage.exportAll(task, handle)) changed = true
        }
      } catch (error: Throwable) {
        recordDiagnostic("tick.failure", "task=${task.id}; ${error.javaClass.simpleName}: ${error.message}")
        Log.e("EesharaTorrent", "Torrent status update failed for ${task.id}", error)
      }
    }
    if (changed) emitSnapshot()
  }

  @Synchronized
  private fun getFiles(id: String): List<Map<String, Any?>> {
    val task = tasks[id] ?: return emptyList()
    val handle = currentHandle(task)
    if (handle != null && task.files.isEmpty()) fileStorage.updateFiles(task, handle)
    if (handle != null) {
      // refresh selection state
      for (f in task.files) {
        try { f.selected = handle.filePriority(f.index) != Priority.IGNORE } catch (_: Throwable) {}
      }
    }
    return task.files.map {
      it.toMap(
        exportedPath = task.fileExports[it.index],
        publicUri = task.filePublicUris[it.index],
        publishError = task.filePublishErrors[it.index],
        done = fileStorage.isFileDone(task, it),
      )
    }
  }

  @Synchronized
  private fun setFilePriorities(id: String, selectedIndexes: List<Int>) {
    val task = tasks[id] ?: throw CodedException("NOT_FOUND", "Download not found", null)
    val handle = currentHandle(task) ?: throw CodedException("INVALID_HANDLE", "Torrent is no longer present in the active session. Remove and add the magnet again.", null)

    val ti = handle.torrentFile() ?: throw CodedException("NOT_READY", "Torrent metadata is not available yet", null)
    val count = ti.numFiles()
    val selected = selectedIndexes.toSet()
    val invalid = selected.filter { it < 0 || it >= count }
    if (invalid.isNotEmpty()) {
      throw CodedException("INVALID_FILE_INDEX", "Selected file index is outside the torrent metadata range: ${invalid.joinToString()}", null)
    }
    if (selected.isEmpty()) {
      throw CodedException("NO_FILES_SELECTED", "Select at least one file to download.", null)
    }

    recordDiagnostic("priority.begin", "${id}; files=${count}; selected=${selected.size}")
    Log.i("EesharaTorrent", "priority begin: task=${id} files=${count} selected=${selected.size}")
    for (i in 0 until count) {
      try {
        handle.filePriority(i, if (selected.contains(i)) Priority.DEFAULT else Priority.IGNORE)
      } catch (e: Throwable) {
        recordDiagnostic("priority.failed", "${id}; index=${i}; ${e.javaClass.simpleName}: ${e.message}\n${e.stackTraceToString().take(8000)}")
        Log.e("EesharaTorrent", "filePriority failed at index=${i} task=${id}", e)
        throw CodedException("PRIORITY_FAILED", "Could not apply file priority at index ${i}: ${e.message ?: e.javaClass.simpleName}", e)
      }
    }
    recordDiagnostic("priority.complete", "${id}; files=${count}")
    for (f in task.files) f.selected = selected.contains(f.index)
    updateTask(id)
    emitSnapshot(force = true)
  }

  @Synchronized
  private fun withHandle(id: String, block: (TorrentHandle) -> Unit) {
    val task = tasks[id] ?: throw CodedException("NOT_FOUND", "Download not found", null)
    val handle = currentHandle(task) ?: run {
      recordDiagnostic("handle.invalid", "task=" + id + "; infoHash=" + (task.infoHash ?: "missing"))
      throw CodedException("INVALID_HANDLE", "Torrent is no longer present in the active session. Remove and add the magnet again.", null)
    }
    block(handle)
  }

  @Synchronized
  private fun currentHandle(task: TaskState): TorrentHandle? {
    val sm = session ?: return null
    val expectedHash = task.infoHash?.lowercase(Locale.US)
    if (expectedHash.isNullOrBlank()) {
      val cached = task.handle
      return cached?.takeIf { try { it.isValid() } catch (_: Throwable) { false } }
    }
    val fresh = try {
      sm.find(Sha1Hash.parseHex(expectedHash))?.takeIf { candidate ->
        try { candidate.isValid() } catch (_: Throwable) { false }
      }
    } catch (error: Throwable) {
      recordDiagnostic("handle.lookup.failure", "task=" + task.id + "; " + error.javaClass.simpleName + ": " + error.message)
      null
    }
    if (fresh != null) task.handle = fresh
    return fresh
  }

  private fun recordDiagnostic(stage: String, detail: String) {
    val message = "$stage: $detail"
    Log.i("EesharaTorrent", message)
    try {
      context().getSharedPreferences("torrent_diagnostics", Context.MODE_PRIVATE)
        .edit()
        .putString("last_stage", message)
        .commit()
    } catch (e: Throwable) {
      Log.e("EesharaTorrent", "Could not persist diagnostic checkpoint", e)
    }
  }

  @Synchronized
  private fun removeTask(id: String, deleteFiles: Boolean) {
    val task = tasks.remove(id) ?: return
    val handle = currentHandle(task)
    try {
      val sm = session
      if (sm != null && handle != null && handle.isValid()) {
        sm.remove(handle)
      }
    } catch (error: Throwable) {
      recordDiagnostic("remove.native.failure", "task=${id}; ${error.javaClass.simpleName}: ${error.message}")
    }
    // The engine is detached now, so its temporary staging copy is no longer needed.
    try { File(task.savePath).deleteRecursively() } catch (error: Throwable) {
      recordDiagnostic("remove.staging.cleanup.failure", "task=${id}; ${error.javaClass.simpleName}: ${error.message}")
    }
    if (deleteFiles) {
      // Completed files have a private copy and a shared copy; delete both on explicit confirmation.
      for (path in task.fileExports.values) fileStorage.deleteExportedPath(path)
      for (uri in task.filePublicUris.values) fileStorage.deletePublishedUri(uri)
    }
    emitSnapshot(force = true)
  }

  @Synchronized
  private fun updateTask(id: String) {
    val task = tasks[id] ?: return
    val handle = currentHandle(task) ?: return
    try {
      val status = handle.status()
      task.progress = status.progress().toDouble().coerceIn(0.0, 1.0)
      task.downloadRate = status.downloadRate().toLong()
      task.peers = status.numPeers()
      task.totalDone = status.totalDone()
      task.totalWanted = status.totalWanted()
      task.state = mapState(handle)
      task.name = safeName(handle)
    } catch (error: Throwable) {
      recordDiagnostic("task.update.failure", "task=${id}; ${error.javaClass.simpleName}: ${error.message}")
    }
  }

  private fun emitSnapshot(force: Boolean = false) {
    val payload = tasks.values.map { it.toMap() }.sortedByDescending { (it["addedAt"] as? Number)?.toLong() ?: 0L }
    val sig = payload.joinToString("|") { t ->
      val files = (t["files"] as? List<*>)?.joinToString(",") { file ->
        val map = file as? Map<*, *>
        val exported = map?.get("exportedPath") != null
        val shared = map?.get("publicUri") != null
        "${map?.get("index")}:$exported:$shared:${map?.get("publishError") ?: ""}"
      }
      "${t["id"]}:${t["state"]}:${t["progress"]}:${t["downloadRate"]}:${t["peers"]}:${t["name"]}:${t["error"]}:$files"
    }
    if (!force && sig == lastSnapshot) return
    lastSnapshot = sig
    try {
      sendEvent("onTorrentUpdate", mapOf("tasks" to payload))
    } catch (_: Throwable) {}
  }
}
