#import "LSAppDelegate.h"
#import "LSDocumentController.h"
#import "LSDocumentWindowController.h"
#import "LSEditor.h"
#import "LSTiming.h"

#import <AppKit/AppKit.h>

int main(int argc, const char *argv[]) {
    (void)argc;
    (void)argv;
    @autoreleasepool {
        for (NSString *argument in NSProcessInfo.processInfo.arguments) {
            if ([argument isEqualToString:@"--trace-timing"]) {
                LSEnableTiming();
                LSTraceTiming(@"process-start", nil);
                break;
            }
        }
        NSApplication *application = NSApplication.sharedApplication;
        // The first document controller created becomes the shared one.
        (void)[[LSDocumentController alloc] init];
        LSAppDelegate *delegate = [[LSAppDelegate alloc] init];
        application.delegate = delegate;
        [delegate installMainMenu];
        [application setActivationPolicy:NSApplicationActivationPolicyRegular];
        // Asking macOS for the installed editors takes a while, and the
        // reader wants the answer with its first message.
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
          (void)LSEditor.shared;
        });
        if (!delegate.smokeTesting) {
            [LSDocumentWindowController prepareReader];
        }
        [application run];
    }
    return 0;
}
