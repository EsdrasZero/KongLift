package br.app.meutreino

import android.content.ActivityNotFoundException
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader

private const val SYSTEM_BAR_COLOR = 0xFF142B40.toInt()
private const val PAGE_BACKGROUND_COLOR = 0xFFF3F6F8.toInt()
private const val DEFAULT_ACCEPT_TYPE = "text/html"
private const val BACK_SCRIPT =
    "typeof window.handleAndroidBack === 'function' && window.handleAndroidBack() === true"

class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    private val openDocument =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            deliverChosenFile(uri)
        }

    private val backCallback =
        object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(BACK_SCRIPT) { handled ->
                    if (handled != "true") leaveApp()
                }
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        webView = createWebView()
        setContentView(createContainer(webView))
        onBackPressedDispatcher.addCallback(this, backCallback)
        webView.loadUrl(AppOrigin.START_URL)
    }

    override fun onDestroy() {
        deliverChosenFile(null)
        webView.destroy()
        super.onDestroy()
    }

    private fun createWebView(): WebView =
        WebView(this).apply {
            setBackgroundColor(PAGE_BACKGROUND_COLOR)
            with(settings) {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(false)
                setGeolocationEnabled(false)
            }
            val assetLoader =
                WebViewAssetLoader.Builder()
                    .addPathHandler(AppOrigin.ASSETS_PATH, WebViewAssetLoader.AssetsPathHandler(this@MainActivity))
                    .build()
            webViewClient = AppWebViewClient(assetLoader, onRendererGone = ::recreate)
            webChromeClient = FileChooserClient()
            addJavascriptInterface(AndroidStorageBridge(FileStateStore(filesDir)), AndroidStorageBridge.JS_NAME)
        }

    private fun createContainer(content: WebView): FrameLayout =
        FrameLayout(this).apply {
            setBackgroundColor(SYSTEM_BAR_COLOR)
            addView(content, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
                val bars =
                    insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsetsCompat.CONSUMED
            }
        }

    private fun leaveApp() {
        backCallback.isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        backCallback.isEnabled = true
    }

    private fun deliverChosenFile(uri: Uri?) {
        pendingFileCallback?.onReceiveValue(uri?.let { arrayOf(it) })
        pendingFileCallback = null
    }

    private inner class FileChooserClient : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            deliverChosenFile(null)
            pendingFileCallback = filePathCallback
            val acceptTypes = fileChooserParams.acceptTypes.filter { it.isNotBlank() }.ifEmpty { listOf(DEFAULT_ACCEPT_TYPE) }
            try {
                openDocument.launch(acceptTypes.toTypedArray())
            } catch (error: ActivityNotFoundException) {
                deliverChosenFile(null)
            }
            return true
        }
    }
}
