"""Checks the built LeanSlides.app's Info.plist: a viewer for exactly the
six presentation types, never an editor, never the default handler on its
own, and runs on macOS 12 or later.

  - one document type, role Viewer, rank Alternate, class LSDocument;
  - its extensions: pptx ppsx potx pptm ppsm potm, and nothing else;
  - its content types: the six presentationml UTIs;
  - every UTI macOS may not know is imported (not exported) with its
    extension and MIME type;
  - LSMinimumSystemVersion 12.0, and no exported types or URL schemes.

Usage: python3 -I tests/hosts/check-macos-plist.py LeanSlides.app
"""

import plistlib
import sys
from pathlib import Path

EXTENSIONS = {"pptx", "ppsx", "potx", "pptm", "ppsm", "potm"}
UTIS = {
    "org.openxmlformats.presentationml.presentation": None,  # declared by macOS
    "org.openxmlformats.presentationml.slideshow": "ppsx",
    "org.openxmlformats.presentationml.template": "potx",
    "org.openxmlformats.presentationml.presentation.macroenabled": "pptm",
    "org.openxmlformats.presentationml.slideshow.macroenabled": "ppsm",
    "org.openxmlformats.presentationml.template.macroenabled": "potm",
}


def main():
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    path = Path(sys.argv[1]) / "Contents" / "Info.plist"
    info = plistlib.loads(path.read_bytes())
    problems = []

    def expect(condition, message):
        if not condition:
            problems.append(message)

    types = info.get("CFBundleDocumentTypes", [])
    expect(len(types) == 1, f"{len(types)} document types, expected 1")
    for entry in types:
        expect(entry.get("CFBundleTypeRole") == "Viewer",
               f"role is {entry.get('CFBundleTypeRole')!r}, expected 'Viewer'")
        expect(entry.get("LSHandlerRank") == "Alternate",
               f"rank is {entry.get('LSHandlerRank')!r}, expected 'Alternate'")
        expect(entry.get("NSDocumentClass") == "LSDocument",
               f"document class is {entry.get('NSDocumentClass')!r}")
        extensions = set(entry.get("CFBundleTypeExtensions", []))
        expect(extensions == EXTENSIONS, f"extensions are {sorted(extensions)}, expected {sorted(EXTENSIONS)}")
        utis = set(entry.get("LSItemContentTypes", []))
        expect(utis == set(UTIS), f"content types are {sorted(utis)}")

    imported = {item.get("UTTypeIdentifier"): item for item in info.get("UTImportedTypeDeclarations", [])}
    for uti, extension in UTIS.items():
        if extension is None:
            continue
        item = imported.get(uti)
        expect(item is not None, f"{uti} is not imported")
        if item is not None:
            tags = item.get("UTTypeTagSpecification", {})
            expect(tags.get("public.filename-extension") == [extension],
                   f"{uti} has extensions {tags.get('public.filename-extension')}, expected [{extension!r}]")
            expect(bool(tags.get("public.mime-type")), f"{uti} has no MIME type")
    expect("UTExportedTypeDeclarations" not in info, "the app exports types it does not own")
    expect("CFBundleURLTypes" not in info, "the app claims URL schemes")
    expect(info.get("LSMinimumSystemVersion") == "12.0",
           f"LSMinimumSystemVersion is {info.get('LSMinimumSystemVersion')!r}, expected '12.0'")

    for problem in problems:
        print(f"FAIL {problem}")
    if problems:
        return 1
    print(f"ok {path}: a viewer for {', '.join(sorted(EXTENSIONS))}, macOS 12 or later")
    return 0


if __name__ == "__main__":
    sys.exit(main())
