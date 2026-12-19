package expo.modules.torrentdownloader

import java.util.Locale

/** Pure file classification and MIME policy; contains no Android state. */
internal object TorrentFilePolicy {
  fun categoryFor(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
    return when (ext) {
      "mp4", "mkv", "avi", "mov", "webm", "m4v", "flv", "ts", "3gp", "wmv" -> "videos"
      "mp3", "m4a", "flac", "wav", "ogg", "aac", "opus", "wma", "aiff" -> "songs"
      else -> "files"
    }
  }
  fun mimeForName(name: String): String {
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
}
