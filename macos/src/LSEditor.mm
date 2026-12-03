#import "LSEditor.h"

#import <AppKit/AppKit.h>

@interface LSEditor ()
@property(nonatomic, readwrite, copy) NSString *kind;
@property(nonatomic, readwrite, copy) NSString *label;
@property(nonatomic, nullable) NSURL *applicationURL;
@end

@implementation LSEditor

+ (LSEditor *)shared {
    static LSEditor *editor;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      editor = [[LSEditor alloc] init];
      [editor resolve];
    });
    return editor;
}

- (void)resolve {
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    NSArray<NSArray<NSString *> *> *known = @[
        @[ @"com.microsoft.Powerpoint", @"powerpoint", @"Open in PowerPoint" ],
        @[ @"com.apple.iWork.Keynote", @"keynote", @"Open in Keynote" ],
    ];
    for (NSArray<NSString *> *candidate in known) {
        NSURL *application = [workspace URLForApplicationWithBundleIdentifier:candidate[0]];
        if (application != nil) {
            self.kind = candidate[1];
            self.label = candidate[2];
            self.applicationURL = application;
            return;
        }
    }
    self.kind = @"none";
    self.label = @"";
    self.applicationURL = nil;
}

- (void)openFileURL:(NSURL *)fileURL
         completion:(void (^)(NSString *_Nullable message, NSString *tone))completion {
    NSURL *application = self.applicationURL;
    if (application == nil) {
        // The reader shows its own, translated, message for "none".
        completion(nil, @"info");
        return;
    }
    NSWorkspaceOpenConfiguration *configuration = [NSWorkspaceOpenConfiguration configuration];
    configuration.activates = YES;
    [NSWorkspace.sharedWorkspace openURLs:@[ fileURL ]
                     withApplicationAtURL:application
                            configuration:configuration
                        completionHandler:^(NSRunningApplication *running, NSError *error) {
                          (void)running;
                          dispatch_async(dispatch_get_main_queue(), ^{
                            if (error != nil) {
                                completion(@"LeanSlides could not start the editor.", @"error");
                            } else {
                                completion(nil, @"info");
                            }
                          });
                        }];
}

@end
