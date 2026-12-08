import SwiftUI
import UIKit
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ClayworksViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Registers the app's own plugins once the Capacitor bridge is up.
class ClayworksViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(ClayworksPrintPlugin())
    }
}

/// window.print() does nothing in a WKWebView, so web/native.js calls this instead:
/// Capacitor.Plugins.ClayworksPrint.printPage({ name }) → the iOS print panel for what the web view shows
/// (the page's @media print rules hide the app chrome on the recipe page).
@objc(ClayworksPrintPlugin)
public class ClayworksPrintPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ClayworksPrintPlugin"
    public let jsName = "ClayworksPrint"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "printPage", returnType: CAPPluginReturnPromise)
    ]

    @objc func printPage(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let webView = self.bridge?.webView else {
                call.reject("The page isn't ready to print.")
                return
            }
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = call.getString("name") ?? "Clayworks"
            let controller = UIPrintInteractionController.shared
            controller.printInfo = info
            controller.printFormatter = webView.viewPrintFormatter()
            controller.present(animated: true) { _, completed, error in
                if let error = error {
                    call.reject(error.localizedDescription)
                } else {
                    call.resolve(["printed": completed])
                }
            }
        }
    }
}
