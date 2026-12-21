// The macOS host's own words (menus, the open panel, alerts) in the
// interface language: the reader's choice, saved as LeanSlidesLanguage, or
// macOS's first preferred language, by the reader's rule (reader.js,
// resolveLanguage): Japanese, Simplified Chinese, or English.
#pragma once

#import <Foundation/Foundation.h>

#include "core/ReaderSettings.h"

NS_ASSUME_NONNULL_BEGIN

static NSString *const LSLanguageKey = @"LeanSlidesLanguage";

// The saved setting. The smoke tests stand a choice in with
// LEANSLIDES_SMOKE_LANGUAGE, which is never saved.
static inline leanslides::settings::Language LSLanguageSetting(void) {
    NSProcessInfo *process = NSProcessInfo.processInfo;
    NSString *smoke = process.environment[@"LEANSLIDES_SMOKE_LANGUAGE"];
    if (smoke.length > 0 && [process.arguments containsObject:@"--smoke-test"]) {
        return leanslides::settings::ParseLanguage(smoke.UTF8String != nullptr ? smoke.UTF8String : "");
    }
    NSString *saved = [NSUserDefaults.standardUserDefaults stringForKey:LSLanguageKey];
    return leanslides::settings::ParseLanguage(saved.UTF8String != nullptr ? saved.UTF8String : "");
}

// "en", "zh-CN", "ja", or "ru". Chinese in Traditional script stays English,
// as in the reader: only Simplified Chinese is translated. Ukrainian and
// Belarusian stay English: only Russian is translated.
static inline NSString *LSInterfaceLanguage(void) {
    const leanslides::settings::Language setting = LSLanguageSetting();
    if (setting != leanslides::settings::Language::Auto) {
        return @(leanslides::settings::LanguageName(setting));
    }
    NSString *first = NSLocale.preferredLanguages.firstObject.lowercaseString;
    if (first == nil) {
        return @"en";
    }
    if ([first isEqualToString:@"ja"] || [first hasPrefix:@"ja-"]) {
        return @"ja";
    }
    if ([first isEqualToString:@"ru"] || [first hasPrefix:@"ru-"]) {
        return @"ru";
    }
    if ([first isEqualToString:@"zh"] || [first hasPrefix:@"zh-"]) {
        for (NSString *traditional in @[ @"zh-hant", @"zh-tw", @"zh-hk", @"zh-mo" ]) {
            if ([first hasPrefix:traditional]) {
                return @"en";
            }
        }
        return @"zh-CN";
    }
    return @"en";
}

// One string in the interface language. Unknown keys return the key.
static inline NSString *LSText(NSString *key) {
    static NSDictionary<NSString *, NSDictionary<NSString *, NSString *> *> *tables;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      tables = @{
          @"en" : @{
              @"about" : @"About LeanSlides",
              @"services" : @"Services",
              @"hide" : @"Hide LeanSlides",
              @"hideOthers" : @"Hide Others",
              @"showAll" : @"Show All",
              @"quit" : @"Quit LeanSlides",
              @"file" : @"File",
              @"open" : @"Open…",
              @"close" : @"Close",
              @"edit" : @"Edit",
              @"copy" : @"Copy",
              @"selectAll" : @"Select All",
              @"window" : @"Window",
              @"minimize" : @"Minimize",
              @"zoom" : @"Zoom",
              @"bringAllToFront" : @"Bring All to Front",
              @"openTitle" : @"Open Presentation",
              @"unsupported" : @"LeanSlides opens PowerPoint presentations only.",
              @"readOnly" : @"LeanSlides is a viewer and does not save presentations.",
          },
          @"zh-CN" : @{
              @"about" : @"关于 LeanSlides",
              @"services" : @"服务",
              @"hide" : @"隐藏 LeanSlides",
              @"hideOthers" : @"隐藏其他",
              @"showAll" : @"全部显示",
              @"quit" : @"退出 LeanSlides",
              @"file" : @"文件",
              @"open" : @"打开…",
              @"close" : @"关闭",
              @"edit" : @"编辑",
              @"copy" : @"拷贝",
              @"selectAll" : @"全选",
              @"window" : @"窗口",
              @"minimize" : @"最小化",
              @"zoom" : @"缩放",
              @"bringAllToFront" : @"前置全部窗口",
              @"openTitle" : @"打开演示文稿",
              @"unsupported" : @"LeanSlides 只能打开 PowerPoint 演示文稿。",
              @"readOnly" : @"LeanSlides 是查看器，不会保存演示文稿。",
          },
          @"ja" : @{
              @"about" : @"LeanSlides について",
              @"services" : @"サービス",
              @"hide" : @"LeanSlides を非表示",
              @"hideOthers" : @"ほかを非表示",
              @"showAll" : @"すべてを表示",
              @"quit" : @"LeanSlides を終了",
              @"file" : @"ファイル",
              @"open" : @"開く…",
              @"close" : @"閉じる",
              @"edit" : @"編集",
              @"copy" : @"コピー",
              @"selectAll" : @"すべてを選択",
              @"window" : @"ウインドウ",
              @"minimize" : @"しまう",
              @"zoom" : @"拡大/縮小",
              @"bringAllToFront" : @"すべてを手前に移動",
              @"openTitle" : @"プレゼンテーションを開く",
              @"unsupported" : @"LeanSlides で開けるのは PowerPoint のプレゼンテーションだけです。",
              @"readOnly" : @"LeanSlides はビューアーなので、プレゼンテーションを保存しません。",
          },
          @"ru" : @{
              @"about" : @"О программе LeanSlides",
              @"services" : @"Службы",
              @"hide" : @"Скрыть LeanSlides",
              @"hideOthers" : @"Скрыть остальные",
              @"showAll" : @"Показать все",
              @"quit" : @"Завершить LeanSlides",
              @"file" : @"Файл",
              @"open" : @"Открыть…",
              @"close" : @"Закрыть",
              @"edit" : @"Правка",
              @"copy" : @"Скопировать",
              @"selectAll" : @"Выбрать все",
              @"window" : @"Окно",
              @"minimize" : @"Свернуть",
              @"zoom" : @"Масштаб",
              @"bringAllToFront" : @"Все окна на передний план",
              @"openTitle" : @"Открыть презентацию",
              @"unsupported" : @"LeanSlides открывает только презентации PowerPoint.",
              @"readOnly" : @"LeanSlides предназначен для просмотра и не сохраняет презентации.",
          },
      };
    });
    NSString *text = tables[LSInterfaceLanguage()][key];
    if (text == nil) {
        text = tables[@"en"][key];
    }
    return text != nil ? text : key;
}

NS_ASSUME_NONNULL_END
