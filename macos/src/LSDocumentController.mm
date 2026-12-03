#import "LSDocumentController.h"

#import "LSDocument.h"
#import "LSText.h"

#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

namespace {

// The macro-enabled types open like the others; the core never runs a macro.
NSArray<NSString *> *SupportedExtensions(void) {
    return @[ @"pptx", @"ppsx", @"potx", @"pptm", @"ppsm", @"potm" ];
}

}  // namespace

@implementation LSDocumentController

+ (BOOL)isSupportedURL:(NSURL *)URL {
    return URL.isFileURL &&
           [SupportedExtensions() containsObject:URL.pathExtension.lowercaseString];
}

- (NSString *)typeForContentsOfURL:(NSURL *)URL error:(NSError **)outError {
    if ([LSDocumentController isSupportedURL:URL]) {
        return LSDocumentTypeName;
    }
    return [super typeForContentsOfURL:URL error:outError];
}

- (Class)documentClassForType:(NSString *)typeName {
    (void)typeName;
    return LSDocument.class;
}

- (NSArray<NSString *> *)documentClassNames {
    return @[ @"LSDocument" ];
}

- (NSString *)defaultType {
    return LSDocumentTypeName;
}

- (void)openDocument:(id)sender {
    (void)sender;
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.title = LSText(@"openTitle");
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    panel.allowsMultipleSelection = YES;
    NSMutableArray<UTType *> *types = [NSMutableArray array];
    for (NSString *extension in SupportedExtensions()) {
        UTType *type = [UTType typeWithFilenameExtension:extension];
        if (type != nil) {
            [types addObject:type];
        }
    }
    panel.allowedContentTypes = types;
    [panel beginWithCompletionHandler:^(NSModalResponse response) {
      if (response != NSModalResponseOK) {
          return;
      }
      for (NSURL *URL in panel.URLs) {
          [self openDocumentWithContentsOfURL:URL
                                      display:YES
                            completionHandler:^(NSDocument *document, BOOL wasOpen, NSError *error) {
                              (void)document;
                              (void)wasOpen;
                              if (error != nil) {
                                  [NSApp presentError:error];
                              }
                            }];
      }
    }];
}

@end
