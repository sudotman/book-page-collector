import Cocoa
import SafariServices
import WebKit

private let extensionBundleIdentifier = "com.satyamkashyap.BookPageCollector.Extension"

final class ViewController: NSViewController, WKNavigationDelegate, WKScriptMessageHandler {
    @IBOutlet var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.navigationDelegate = self
        webView.configuration.userContentController.add(self, name: "controller")
        if let page = Bundle.main.url(forResource: "Main", withExtension: "html"),
           let resources = Bundle.main.resourceURL {
            webView.loadFileURL(page, allowingReadAccessTo: resources)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleIdentifier) { state, _ in
            guard let state else { return }
            let isEnabled = state.isEnabled
            DispatchQueue.main.async {
                webView.evaluateJavaScript("show(\(isEnabled))")
            }
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.body as? String == "open-preferences" else { return }
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier) { error in
            guard error != nil else { return }
            DispatchQueue.main.async {
                let alert = NSAlert()
                alert.messageText = "Open Safari Settings → Extensions"
                alert.informativeText = "If Book Page Collector is missing, allow unsigned extensions in Safari’s Developer settings."
                alert.runModal()
            }
        }
    }
}
