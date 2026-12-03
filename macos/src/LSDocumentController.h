#pragma once

#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

// Opens only the six presentation types; the open panel offers only them.
@interface LSDocumentController : NSDocumentController
+ (BOOL)isSupportedURL:(NSURL *)URL;
@end

NS_ASSUME_NONNULL_END
