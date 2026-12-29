package br.app.konglift

import android.webkit.JavascriptInterface

const val RELEASES_URL = "https://github.com/EsdrasZero/KongLift/releases/latest"

fun interface UrlOpener {
    fun open(url: String): Boolean
}

class AndroidUpdatesBridge(private val versionName: String, private val opener: UrlOpener) {
    @JavascriptInterface
    fun installedVersion(): String = versionName

    @JavascriptInterface
    fun openReleasesPage(): Boolean = opener.open(RELEASES_URL)

    companion object {
        const val JS_NAME = "AndroidUpdates"
    }
}
