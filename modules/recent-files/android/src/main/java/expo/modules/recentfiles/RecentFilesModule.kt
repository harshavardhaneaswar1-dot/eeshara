package expo.modules.recentfiles

import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Android-only helper for the Files tab.
 *
 * Android has no runtime permission that grants broad document access. The
 * user has to enable "All files access" in system settings; once that is on,
 * MediaStore.Files exposes every indexed file on the primary shared volume.
 */
class RecentFilesModule : Module() {
  /**
   * The intent that arrived while the app was already running. A cold-start
   * intent lives on Activity.intent and is read the first time JavaScript asks
   * for a file, because OnNewIntent is not delivered for the launching intent.
   */
  @Volatile
  private var pendingIntent: Intent? = null

  override fun definition() = ModuleDefinition {
    Name("RecentFiles")
    Events("onIncomingFile")

    OnNewIntent { intent ->
      if (!isIncomingIntent(intent)) {
        return@OnNewIntent
      }
      if (incomingUri(intent) == null) {
        return@OnNewIntent
      }
      pendingIntent = intent
      // The payload is copied on a background thread when JavaScript asks for
      // it, so the intent event only wakes the JS listener.
      sendEvent("onIncomingFile")
    }

    Function("isGranted") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        // The all-files model only exists on Android 11+.
        false
      } else {
        Environment.isExternalStorageManager()
      }
    }

    Function("openSettings") {
      val context = appContext.reactContext ?: return@Function Unit

      val primary = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
          data = Uri.parse("package:${context.packageName}")
        }
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
        }
      }
      primary.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

      try {
        context.startActivity(primary)
      } catch (_: Exception) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          val fallback = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          try {
            context.startActivity(fallback)
          } catch (_: Exception) {
            // Nothing else we can open; the UI keeps its manual retry button.
          }
        }
      }
    }

    AsyncFunction("listWhatsAppDocuments") { limit: Int ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !Environment.isExternalStorageManager()) {
        return@AsyncFunction emptyList<Map<String, Any?>>()
      }
      queryWhatsAppDocuments(limit)
    }

    AsyncFunction("listRecentFiles") { extensions: List<String>, limit: Int ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !Environment.isExternalStorageManager()) {
        return@AsyncFunction emptyList<Map<String, Any?>>()
      }
      queryRecentFiles(extensions, limit)
    }

    /**
     * Deletes only a file URI surfaced by this module.
     *
     * Prefer MediaStore so its index is updated. On Android builds where the
     * provider refuses a direct delete despite All files access, resolve the
     * MediaStore DATA path and delete the actual shared-storage file. Every
     * path is canonicalized and constrained to primary shared storage.
     */
    AsyncFunction("deleteFile") { rawUri: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !Environment.isExternalStorageManager()) {
        return@AsyncFunction false
      }
      val context = appContext.reactContext ?: return@AsyncFunction false
      val storageRoot = Environment.getExternalStorageDirectory().canonicalFile
      fun safeSharedFile(rawPath: String?): File? {
        if (rawPath.isNullOrBlank()) return null
        return try {
          val candidate = File(rawPath).canonicalFile
          val rootPrefix = storageRoot.path.trimEnd(File.separatorChar) + File.separator
          if (candidate.path.startsWith(rootPrefix) && candidate.isFile) candidate else null
        } catch (_: Exception) {
          null
        }
      }

      try {
        val parsed = Uri.parse(rawUri)
        when (parsed.scheme?.lowercase()) {
          "content" -> {
            // Files listed from MediaStore use its "media" authority. Do not
            // accept arbitrary content-provider URIs from outside the Files tab.
            if (parsed.authority != "media") return@AsyncFunction false
            try {
              if (context.contentResolver.delete(parsed, null, null) > 0) {
                true
              } else {
                val dataPath = context.contentResolver.query(
                  parsed,
                  arrayOf(MediaStore.MediaColumns.DATA),
                  null,
                  null,
                  null
                )?.use { cursor ->
                  if (cursor.moveToFirst()) {
                    val column = cursor.getColumnIndex(MediaStore.MediaColumns.DATA)
                    if (column >= 0 && !cursor.isNull(column)) cursor.getString(column) else null
                  } else null
                }
                val target = safeSharedFile(dataPath)
                target?.delete() == true
              }
            } catch (_: SecurityException) {
              val dataPath = context.contentResolver.query(
                parsed,
                arrayOf(MediaStore.MediaColumns.DATA),
                null,
                null,
                null
              )?.use { cursor ->
                if (cursor.moveToFirst()) {
                  val column = cursor.getColumnIndex(MediaStore.MediaColumns.DATA)
                  if (column >= 0 && !cursor.isNull(column)) cursor.getString(column) else null
                } else null
              }
              safeSharedFile(dataPath)?.delete() == true
            }
          }
          "file" -> {
            val path = parsed.path ?: return@AsyncFunction false
            safeSharedFile(path)?.delete() == true
          }
          else -> false
        }
      } catch (_: Exception) {
        false
      }
    }

    /**
     * Consumes one "Open with" or Share intent and returns the copied document.
     *
     * The content:// URI from another app is only readable for a short grant,
     * so the file is copied into Eeshara's cache before it reaches the viewer.
     * Returns null when there is no pending file (the normal case).
     */
    AsyncFunction("getIncomingFile") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      consumeIncomingFile(context)
    }
  }

  private data class IncomingIntent(
    val uri: Uri,
    val action: String?,
    val mimeType: String?
  )

  private data class IncomingMetadata(
    val name: String,
    val size: Long,
    val mimeType: String?
  )

  /** Reads the file URI from either an ACTION_VIEW or an ACTION_SEND intent. */
  private fun incomingUri(intent: Intent): Uri? {
    return when (intent.action) {
      Intent.ACTION_VIEW -> intent.data
      Intent.ACTION_SEND -> {
        val stream = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        // Some share sheets only fill ClipData instead of EXTRA_STREAM.
        stream ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
      }
      else -> null
    }
  }

  /**
   * True only for intents that carry a document. A deep link also arrives as
   * ACTION_VIEW, so the URI scheme separates `music://` links (handled by
   * expo-router) from `content://`/`file://` documents from another app.
   */
  private fun isIncomingIntent(intent: Intent): Boolean {
    return when (intent.action) {
      Intent.ACTION_VIEW -> {
        val scheme = intent.data?.scheme?.lowercase()
        scheme == "content" || scheme == "file"
      }
      Intent.ACTION_SEND -> true
      else -> false
    }
  }

  private fun takeIncomingIntent(): IncomingIntent? {
    val queued = pendingIntent
    if (queued != null) {
      pendingIntent = null
      val uri = incomingUri(queued)
      val action = queued.action
      val mimeType = queued.type
      clearIncomingReference(queued)
      return if (uri == null) null else IncomingIntent(uri, action, mimeType)
    }

    val activity = appContext.currentActivity ?: return null
    val launch = activity.intent ?: return null
    if (!isIncomingIntent(launch)) {
      return null
    }

    val uri = incomingUri(launch)
    val action = launch.action
    val mimeType = launch.type
    // The launch intent stays attached to the activity for its whole life.
    // Clear the file reference after examining it so it cannot be opened twice.
    clearIncomingReference(launch)

    return if (uri == null) null else IncomingIntent(uri, action, mimeType)
  }

  private fun clearIncomingReference(intent: Intent) {
    intent.data = null
    intent.removeExtra(Intent.EXTRA_STREAM)
    intent.clipData = null
  }

  private fun consumeIncomingFile(context: Context): Map<String, Any?>? {
    val incoming = takeIncomingIntent() ?: return null
    val metadata = resolveMetadata(context, incoming)
    val isPdf = metadata.mimeType == "application/pdf" ||
      metadata.name.endsWith(".pdf", ignoreCase = true)
    if (!isPdf) {
      return null
    }

    val cached = copyToCache(context, incoming.uri, metadata) ?: return null
    val size = if (metadata.size > 0) metadata.size else cached.length()
    return mapOf(
      "uri" to Uri.fromFile(cached).toString(),
      "name" to metadata.name,
      "mimeType" to (metadata.mimeType ?: "application/pdf"),
      "size" to size,
      "modifiedAt" to System.currentTimeMillis(),
      "folder" to "Incoming",
      "source" to if (incoming.action == Intent.ACTION_SEND) "share" else "open-with"
    )
  }

  private fun resolveMetadata(context: Context, incoming: IncomingIntent): IncomingMetadata {
    var providerName: String? = null
    var providerSize = -1L
    try {
      context.contentResolver
        .query(
          incoming.uri,
          arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
          null,
          null,
          null
        )
        ?.use { cursor ->
          if (cursor.moveToFirst()) {
            val nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            val sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE)
            if (nameColumn >= 0 && !cursor.isNull(nameColumn)) {
              providerName = cursor.getString(nameColumn)
            }
            if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) {
              providerSize = cursor.getLong(sizeColumn)
            }
          }
        }
    } catch (_: Exception) {
      // Providers are allowed to reject metadata queries; copying can still work.
    }

    val resolverMime = try {
      context.contentResolver.getType(incoming.uri)
    } catch (_: Exception) {
      null
    }
    val mimeType = (resolverMime ?: incoming.mimeType)?.lowercase()
    val rawName = providerName?.takeIf { it.isNotBlank() }
      ?: incoming.uri.lastPathSegment?.takeIf { it.isNotBlank() }
      ?: "document"
    var name = sanitizeFileName(rawName)
    // A PDF shared without a name still needs the extension so the viewer and
    // the cache file both classify it correctly.
    if (mimeType == "application/pdf" && !name.contains('.')) {
      name = "$name.pdf"
    }
    return IncomingMetadata(name, providerSize, mimeType)
  }

  private fun copyToCache(
    context: Context,
    source: Uri,
    metadata: IncomingMetadata
  ): File? {
    val directory = File(context.cacheDir, "incoming-documents")
    if (!directory.exists() && !directory.mkdirs()) {
      return null
    }
    pruneIncoming(directory)

    val extension = when {
      metadata.mimeType == "application/pdf" -> "pdf"
      else -> fileExtension(metadata.name) ?: "pdf"
    }
    val target = try {
      File.createTempFile("eeshara-", ".$extension", directory)
    } catch (_: Exception) {
      return null
    }

    val input = try {
      context.contentResolver.openInputStream(source)
    } catch (_: Exception) {
      null
    }
    if (input == null) {
      target.delete()
      return null
    }

    return try {
      input.use { stream ->
        target.outputStream().use { output -> stream.copyTo(output) }
      }
      target
    } catch (_: Exception) {
      target.delete()
      null
    }
  }

  /** Keeps the cache bounded: at most 20 copies, none older than a week. */
  private fun pruneIncoming(directory: File) {
    val files = directory.listFiles()?.sortedByDescending { it.lastModified() } ?: return
    val cutoff = System.currentTimeMillis() - 7L * 24 * 60 * 60 * 1000
    files.forEachIndexed { index, file ->
      if (index >= 20 || file.lastModified() < cutoff) {
        file.delete()
      }
    }
  }

  private fun fileExtension(name: String): String? {
    val dot = name.lastIndexOf('.')
    if (dot < 0 || dot == name.length - 1) {
      return null
    }
    return name
      .substring(dot + 1)
      .filter { it.isLetterOrDigit() }
      .lowercase()
      .take(12)
      .takeIf { it.isNotEmpty() }
  }

  /** Strips path separators so a shared display name cannot escape the cache. */
  private fun sanitizeFileName(raw: String): String {
    val base = raw
      .substringAfterLast('/')
      .substringAfterLast('\\')
      .replace(Regex("[\\r\\n\\t]"), " ")
      .replace(Regex("[^A-Za-z0-9._ ()-]"), "_")
      .trim('.', ' ')
    return base.ifEmpty { "document" }.take(120)
  }

  private fun queryRecentFiles(extensions: List<String>, limit: Int): List<Map<String, Any?>> {
    val context = appContext.reactContext ?: return emptyList()
    val normalized = extensions
      .map { it.trim().lowercase().removePrefix(".") }
      .filter { it.isNotEmpty() }
      .distinct()

    if (limit <= 0) {
      return emptyList()
    }

    val collection = MediaStore.Files.getContentUri("external")
    val projection = arrayOf(
      MediaStore.Files.FileColumns._ID,
      MediaStore.Files.FileColumns.DISPLAY_NAME,
      MediaStore.Files.FileColumns.MIME_TYPE,
      MediaStore.Files.FileColumns.SIZE,
      MediaStore.Files.FileColumns.DATE_MODIFIED,
      MediaStore.Files.FileColumns.RELATIVE_PATH,
      MediaStore.Files.FileColumns.DATA
    )
    // Documents only: MediaStore also indexes photos, music, videos and
    // archives, and the Files tab must never show them. Files with a null MIME
    // type still pass so an older index entry is not lost; JavaScript filters
    // those by extension.
    val mimeColumn = MediaStore.Files.FileColumns.MIME_TYPE
    val documentClause = "(" +
      "$mimeColumn IS NULL OR (" +
      "$mimeColumn NOT LIKE 'image/%' AND " +
      "$mimeColumn NOT LIKE 'audio/%' AND " +
      "$mimeColumn NOT LIKE 'video/%' AND " +
      "$mimeColumn NOT LIKE '%zip%' AND " +
      "$mimeColumn NOT LIKE '%rar%' AND " +
      "$mimeColumn NOT LIKE '%7z%' AND " +
      "$mimeColumn NOT LIKE '%compressed%' AND " +
      "$mimeColumn NOT LIKE '%tar%'" +
      "))"
    // No extension list means every document type; the filter is kept so a
    // future caller can still ask for a narrower slice.
    val extensionClause = if (normalized.isEmpty()) {
      null
    } else {
      normalized.joinToString(" OR ", prefix = "(", postfix = ")") {
        "${MediaStore.Files.FileColumns.DISPLAY_NAME} LIKE ?"
      }
    }
    val selection = if (extensionClause == null) {
      documentClause
    } else {
      "$documentClause AND $extensionClause"
    }
    val selectionArgs = if (normalized.isEmpty()) {
      null
    } else {
      normalized.map { "%.$it" }.toTypedArray()
    }
    val sortOrder = "${MediaStore.Files.FileColumns.DATE_MODIFIED} DESC"

    val result = mutableListOf<Map<String, Any?>>()
    try {
      context.contentResolver
        .query(collection, projection, selection, selectionArgs, sortOrder)
        ?.use { cursor ->
          val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
          val nameColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.DISPLAY_NAME)
          val mimeColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MIME_TYPE)
          val sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.SIZE)
          val modifiedColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.DATE_MODIFIED)
          val relativeColumn = cursor.getColumnIndex(MediaStore.Files.FileColumns.RELATIVE_PATH)
          val dataColumn = cursor.getColumnIndex(MediaStore.Files.FileColumns.DATA)

          while (cursor.moveToNext() && result.size < limit) {
            val id = cursor.getLong(idColumn)
            val name = cursor.getString(nameColumn) ?: continue
            val mime = if (cursor.isNull(mimeColumn)) null else cursor.getString(mimeColumn)
            val size = if (cursor.isNull(sizeColumn)) 0L else cursor.getLong(sizeColumn)
            // MediaStore stores DATE_MODIFIED in seconds; JS expects milliseconds.
            val modifiedAt = if (cursor.isNull(modifiedColumn)) {
              0L
            } else {
              cursor.getLong(modifiedColumn) * 1000L
            }
            val relative = if (relativeColumn >= 0 && !cursor.isNull(relativeColumn)) {
              cursor.getString(relativeColumn)
            } else {
              null
            }
            val data = if (dataColumn >= 0 && !cursor.isNull(dataColumn)) {
              cursor.getString(dataColumn)
            } else {
              null
            }

            result.add(
              mapOf(
                "uri" to ContentUris.withAppendedId(collection, id).toString(),
                "name" to name,
                "mimeType" to mime,
                "size" to size,
                "modifiedAt" to modifiedAt,
                "folder" to folderName(relative, data)
              )
            )
          }
        }
    } catch (_: Exception) {
      // A revoked permission or a provider hiccup must not crash the tab.
      return emptyList()
    }
    return result
  }

  private fun folderName(relativePath: String?, dataPath: String?): String {
    val fromRelative = relativePath?.trim('/')?.takeIf { it.isNotEmpty() }
    if (fromRelative != null) {
      return fromRelative
    }

    val parent = dataPath?.substringBeforeLast('/', "")?.takeIf { it.isNotEmpty() }
    val name = parent?.substringAfterLast('/')?.takeIf { it.isNotEmpty() }
    return when (name) {
      null, "0", "emulated" -> "Internal storage"
      else -> name
    }
  }

  /**
   * Extensions that are never documents. Kept in step with the MediaStore query's
   * MIME exclusion: WhatsApp keeps photos, audio, videos and archives inside
   * `Media/WhatsApp Documents` too, and those must not land in the document list.
   */
  private val MEDIA_EXTENSIONS = setOf(
    // images
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "heic", "heif", "avif", "tif", "tiff", "svg",
    // audio
    "mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "flac", "amr", "mid", "midi", "wma",
    // video
    "mp4", "m4v", "mkv", "mov", "webm", "avi", "3gp", "flv", "wmv", "mpg", "mpeg",
    // archives
    "zip", "rar", "7z", "tar", "gz", "bz2", "xz", "tgz", "iso",
    // temp
    "tmp", "part", "crdownload", "download", "nomedia", "bin", "db",
  )

  private fun isDocumentExtension(name: String): Boolean {
    val dot = name.lastIndexOf('.')
    if (dot <= 0 || dot == name.length - 1) {
      // No extension — WhatsApp dumps hashed temp files here; they are never
      // documents worth listing.
      return false
    }
    return name.substring(dot + 1).lowercase() !in MEDIA_EXTENSIONS
  }

  private fun documentMimeType(name: String): String? {
    val extension = name.substringAfterLast('.', "").lowercase()
    if (extension.isEmpty()) return null
    return when (extension) {
      "pdf" -> "application/pdf"
      "doc", "dot" -> "application/msword"
      "docx", "dotx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      "docm" -> "application/vnd.ms-word.document.macroEnabled.12"
      "xls" -> "application/vnd.ms-excel"
      "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      "xlsm" -> "application/vnd.ms-excel.sheet.macroEnabled.12"
      "ppt" -> "application/vnd.ms-powerpoint"
      "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
      "pptm" -> "application/vnd.ms-powerpoint.presentation.macroEnabled.12"
      "csv" -> "text/csv"
      "tsv" -> "text/tab-separated-values"
      "txt" -> "text/plain"
      "md", "markdown" -> "text/markdown"
      "rtf" -> "application/rtf"
      "odt" -> "application/vnd.oasis.opendocument.text"
      "ods" -> "application/vnd.oasis.opendocument.spreadsheet"
      "odp" -> "application/vnd.oasis.opendocument.presentation"
      "json" -> "application/json"
      "xml" -> "application/xml"
      "html", "htm" -> "text/html"
      "srt", "vtt" -> "text/plain"
      "tex" -> "application/x-tex"
      else -> null
    }
  }

  /**
   * WhatsApp Documents folders, old and new layouts and both app variants.
   *
   * These are on shared storage, so with "All files access" they can be read
   * directly. The Private folder is not in MediaStore at all, and the global
   * MediaStore feed (newest-first, ~150 rows) drops all but the very latest
   * WhatsApp documents — so the Files tab never showed them.
   */
  private val WHATSAPP_DOCUMENT_ROOTS = listOf(
    "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents",
    "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Documents",
    "WhatsApp/Media/WhatsApp Documents",
    "WhatsApp Business/Media/WhatsApp Business Documents",
  )

  private fun relativeFolder(external: File, parent: File?): String {
    if (parent == null) return "WhatsApp Documents"
    return try {
      val relative = parent.relativeTo(external).path.replace('\\', '/')
      if (relative.isNotEmpty()) relative else "WhatsApp Documents"
    } catch (_: Exception) {
      parent.name.ifBlank { "WhatsApp Documents" }
    }
  }

  private fun queryWhatsAppDocuments(limit: Int): List<Map<String, Any?>> {
    val context = appContext.reactContext ?: return emptyList()
    if (limit <= 0) return emptyList()

    val external = Environment.getExternalStorageDirectory()
    val candidates = try {
      val files = mutableListOf<File>()
      for (relativeRoot in WHATSAPP_DOCUMENT_ROOTS) {
        val root = File(external, relativeRoot)
        if (!root.isDirectory) continue
        // depth 2 covers {root}/each file, {root}/Sent/x, {root}/Private/x
        root.walkTopDown().maxDepth(2).forEach { entry ->
          if (entry.isFile && !entry.isHidden && isDocumentExtension(entry.name)) {
            files.add(entry)
          }
        }
      }
      files.sortedByDescending { it.lastModified() }.take(limit)
    } catch (_: Exception) {
      return emptyList()
    }

    if (candidates.isEmpty()) return emptyList()

    // Prefer the MediaStore row (a content:// URI) so external apps can read the
    // file with a read grant. Files that MediaStore does not index — everything
    // inside WhatsApp's Private folder — fall back to a file:// URI; the internal
    // viewer can read those with the same permission.
    val collection = MediaStore.Files.getContentUri("external")
    val idByDataPath = HashMap<String, Long>(candidates.size)
    candidates.map { it.absolutePath }.chunked(900).forEach { chunk ->
      val placeholders = chunk.joinToString(",") { "?" }
      try {
        context.contentResolver
          .query(
            collection,
            arrayOf(MediaStore.Files.FileColumns._ID, MediaStore.Files.FileColumns.DATA),
            "${MediaStore.Files.FileColumns.DATA} IN ($placeholders)",
            chunk.toTypedArray(),
            null
          )
          ?.use { cursor ->
            val idColumn = cursor.getColumnIndex(MediaStore.Files.FileColumns._ID)
            val dataColumn = cursor.getColumnIndex(MediaStore.Files.FileColumns.DATA)
            if (idColumn >= 0 && dataColumn >= 0) {
              while (cursor.moveToNext()) {
                idByDataPath[cursor.getString(dataColumn)] = cursor.getLong(idColumn)
              }
            }
          }
      } catch (_: Exception) {
        // Chunk failed — keep going; the fallback URI still works.
      }
    }

    return candidates.map { file ->
      val path = file.absolutePath
      val id = idByDataPath[path]
      val uri = if (id != null) {
        ContentUris.withAppendedId(collection, id).toString()
      } else {
        Uri.fromFile(file).toString()
      }
      mapOf(
        "uri" to uri,
        "name" to file.name,
        "mimeType" to documentMimeType(file.name),
        "size" to file.length(),
        "modifiedAt" to file.lastModified(),
        "folder" to relativeFolder(external, file.parentFile)
      )
    }
  }
}
