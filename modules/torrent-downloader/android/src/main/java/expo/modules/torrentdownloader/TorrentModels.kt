package expo.modules.torrentdownloader

import java.util.concurrent.ConcurrentHashMap
import org.libtorrent4j.TorrentHandle

data class FileState(
  val index: Int,
  val name: String,
  val path: String,
  val size: Long,
  var selected: Boolean = true,
) {
  fun toMap(
    exportedPath: String?,
    publicUri: String?,
    publishError: String?,
    done: Boolean,
  ): Map<String, Any?> {
    return mapOf(
      "index" to index,
      "name" to name,
      "path" to path,
      "size" to size,
      "selected" to selected,
      "done" to done,
      "exportedPath" to exportedPath,
      "publicUri" to publicUri,
      "publishError" to publishError,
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
  val filePublicUris: MutableMap<Int, String> = ConcurrentHashMap(),
  val filePublishErrors: MutableMap<Int, String> = ConcurrentHashMap(),
  val filePublishAttempts: MutableMap<Int, Int> = ConcurrentHashMap(),
  val filePublishRetryAt: MutableMap<Int, Long> = ConcurrentHashMap(),
) {
  fun toMap(): Map<String, Any?> {
    val exported = fileExports.toMap()
    val publicUris = filePublicUris.toMap()
    val publishErrors = filePublishErrors.toMap()
    val fileMaps = files.map {
      it.toMap(
        exportedPath = exported[it.index],
        publicUri = publicUris[it.index],
        publishError = publishErrors[it.index],
        done = exported[it.index] != null,
      )
    }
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
