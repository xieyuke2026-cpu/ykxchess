import Foundation

/// Locates the bundled `chess-marvis.html` payload.
///
/// The file is a byte-for-byte copy of the original single-file web app and is
/// never modified by this application (neither on disk nor in the bundle).
enum HTMLResource {

    static let baseName = "chess-marvis"
    static let fileExtension = "html"
    static let fileName = "\(baseName).\(fileExtension)"

    /// URL of the HTML inside the app bundle.
    static func url(in bundle: Bundle = .main) -> URL? {
        // Flattened resource (classic behaviour).
        if let url = bundle.url(forResource: baseName, withExtension: fileExtension) {
            return url
        }
        // Kept inside a "Resources" folder.
        if let url = bundle.url(forResource: baseName, withExtension: fileExtension, subdirectory: "Resources") {
            return url
        }
        // Last resort: walk the bundle.
        if let root = bundle.resourceURL,
           let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) {
            for case let file as URL in enumerator where file.lastPathComponent == fileName {
                return file
            }
        }
        return nil
    }

    /// Raw bytes of the HTML document.
    static func data(in bundle: Bundle = .main) -> Data? {
        guard let url = url(in: bundle) else { return nil }
        return try? Data(contentsOf: url)
    }
}
