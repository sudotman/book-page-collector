import SafariServices

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    private static let queue = DispatchQueue(label: "BookPageCollector.Archive")

    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any]

        Self.queue.async {
            let result: [String: Any]
            do {
                guard let message else { throw ArchiveError.invalidRequest }
                result = try ArchiveStore().handle(message)
            } catch {
                result = ["error": error.localizedDescription]
            }

            let response = NSExtensionItem()
            response.userInfo = [SFExtensionMessageKey: result]
            context.completeRequest(returningItems: [response], completionHandler: nil)
        }
    }
}
