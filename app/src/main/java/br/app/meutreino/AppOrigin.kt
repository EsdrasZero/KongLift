package br.app.meutreino

import androidx.webkit.WebViewAssetLoader

object AppOrigin {
    const val HOST = WebViewAssetLoader.DEFAULT_DOMAIN
    const val ASSETS_PATH = "/assets/"
    const val START_URL = "https://$HOST${ASSETS_PATH}index.html"
    const val JAVASCRIPT_MIME = "text/javascript"

    fun isAppUrl(scheme: String?, host: String?): Boolean = scheme == "https" && host == HOST

    fun mimeTypeOverride(path: String?): String? =
        if (path != null && path.endsWith(".js", ignoreCase = true)) JAVASCRIPT_MIME else null
}
