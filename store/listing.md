# LeanSlides Microsoft Store listing

Paste each field into Partner Center > your app > Submission > Store listings, one block per language: English (United States), Japanese (Japan), Chinese (Simplified) and Chinese (Traditional). On 2026-11-25 the Japanese and Chinese text, search terms and captions were translated back to English with Google Translate, and each read back with the English meaning. In zh-TW, 備忘稿, 佈景主題 and 開啟 came back as "memo", "set themes" and "turn on"; they are the usual Traditional Chinese Windows words for speaker notes, theme and open, so they were kept.

## Product

- Product name (reserve this exact name): LeanSlides. The MSIX manifest DisplayName is set to it, and the executable and window title use the same name. It is the same in every language.
- Publisher display name: Lean Apps Studio
- Version in this pack: 0.4.0 (package version 0.4.0.0)
- File types it opens: presentations (.pptx, .ppsx, .potx) and macro-enabled presentations (.pptm, .ppsm, .potm), whose macros never run
- The name, short title and search terms must not contain another vendor's product name. None of the values below do.

## Category

- Category: Productivity
- Subcategory or secondary category: Utilities & tools

## Links

- Website: https://abooodbah.github.io/leanslides/
- Support contact: https://github.com/abooodbah/leanslides/issues
- Privacy policy: https://abooodbah.github.io/leanslides/#privacy-policy

## Additional information

- Pricing: Free. No in-app purchases, no ads, no subscriptions.
- Personal information: the app does not access, collect, or transmit personal information.
- System requirements: Windows 10 version 1809 or later, or Windows 11, x64. Needs the Microsoft Edge WebView2 Runtime, which is part of Windows 11 and is installed on supported Windows 10 PCs by Windows Update.

## Screenshots

`store/listing-images.json` holds the icon, the wide artwork, the five Desktop screenshots (1920x1080) and their captions. The "Store page pictures" workflow sends them to the Store: run it from `main` with `check`, then `publish`. The "Screenshots" workflow captures the real app with made-up files.

| File | en-US | ja-JP | zh-CN | zh-TW |
| --- | --- | --- | --- | --- |
| `01-slides.png` | Your slides, ready to read, with thumbnails on the side. | スライドをすぐに読めます。横にサムネイルが並びます。 | 幻灯片打开即可阅读，旁边显示缩略图。 | 投影片開啟即可閱讀，旁邊顯示縮圖。 |
| `02-present.png` | Press F5 to present full screen. | F5 キーを押すと全画面で発表します。 | 按 F5 全屏放映。 | 按 F5 全螢幕播放。 |
| `03-notes.png` | Read the speaker notes under each slide. | 各スライドの下に発表者ノートを表示できます。 | 在每张幻灯片下方阅读演讲者备注。 | 在每張投影片下方閱讀備忘稿。 |
| `04-find.png` | Find a word across every slide. | すべてのスライドから言葉を検索できます。 | 在所有幻灯片中查找词语。 | 在所有投影片中尋找字詞。 |
| `05-dark.png` | Dark theme for late nights. | 夜遅くの作業に便利なダークテーマ。 | 适合深夜使用的深色主题。 | 適合深夜使用的深色佈景主題。 |

## English (United States), en-US

### Short title (50 characters or fewer)

LeanSlides

### Short description

Read and present slide decks. Macros and embedded objects never run.

(68 characters.)

### Description

LeanSlides opens presentation files for reading and presenting. It is a read-only viewer: you can look at the slides, present them, and copy their text, but you cannot edit them.

It opens .pptx, .ppsx, and .potx files, and the macro-enabled .pptm, .ppsm, and .potm files. Macros, OLE objects, and ActiveX controls never run, and nothing a file links to is fetched from the internet.

Slide thumbnails sit beside the current slide. Move between slides with the keyboard, fit the slide to the window or zoom in, and press F5 to present full screen. You can show the speaker notes, find text across all slides, and open several files as tabs in one window.

Charts, SmartArt, video, and similar objects show the picture the file stores for them, or a labelled box where there is none.

Five themes. The interface is in English, Simplified Chinese, Japanese, and Russian. No account, no ads, and no telemetry.

LeanSlides draws slides with the Microsoft Edge WebView2 Runtime that Windows provides. It is free and open source under the MIT License.

### Product features

- Opens .pptx, .ppsx, and .potx presentations
- Opens macro-enabled .pptm, .ppsm, and .potm files without running their macros
- Macros, OLE objects, and ActiveX controls never run
- Nothing a file links to is fetched
- Slide thumbnails and keyboard navigation
- Fit to window and zoom
- Press F5 to present full screen
- Speaker notes
- Find text across all slides
- Copy the text of a slide
- Several files open as tabs in one window
- Charts, SmartArt, and video show the stored picture or a labelled box
- Five themes
- Interface in English, Simplified Chinese, Japanese, and Russian
- No account, no ads, no telemetry
- Free and open source (MIT License)

### Search terms (7)

- pptx viewer
- presentation viewer
- slide viewer
- pptx reader
- ppsx viewer
- slideshow viewer
- open pptx

### What's new in this version

A presentation now reopens on the slide you left it on, and a file opens straight on its slide. Switching between tabs no longer goes back to the first slide. You can delete the remembered positions in the settings.

### Copyright and trademark info

Copyright (c) 2026 Abdulfatah Bahbouh. Released under the MIT License.

## Japanese (Japan), ja-JP

### Short title (50 characters or fewer)

LeanSlides

### Short description

スライドを読み、発表するためのアプリです。マクロや埋め込みオブジェクトは実行されません。

### Description

LeanSlides は、プレゼンテーション ファイルを読み、発表するためのアプリです。表示専用です。スライドを見る、発表する、テキストをコピーすることはできますが、編集はできません。

.pptx、.ppsx、.potx ファイルと、マクロ有効の .pptm、.ppsm、.potm ファイルを開きます。マクロ、OLE オブジェクト、ActiveX コントロールは実行されません。ファイルがリンクしているものをインターネットから取得することもありません。

現在のスライドの横に、スライドのサムネイルが表示されます。キーボードでスライドを移動できます。スライドをウィンドウに合わせたり、拡大したりできます。F5 キーを押すと全画面で発表します。発表者ノートの表示、すべてのスライドの検索、複数のファイルをタブで開くこともできます。

グラフ、SmartArt、動画などのオブジェクトは、ファイルに保存されている画像で表示されます。画像がない場合は、ラベル付きの枠で表示されます。

テーマは 5 種類です。表示言語は英語、簡体字中国語、日本語、ロシア語です。アカウント、広告、テレメトリはありません。

LeanSlides は、Windows に含まれる Microsoft Edge WebView2 ランタイムでスライドを描画します。MIT ライセンスの無料のオープンソース ソフトウェアです。

### Product features

- .pptx、.ppsx、.potx のプレゼンテーションを開く
- マクロ有効の .pptm、.ppsm、.potm ファイルを、マクロを実行せずに開く
- マクロ、OLE オブジェクト、ActiveX コントロールは実行されない
- ファイルがリンクしているものは取得しない
- スライドのサムネイルとキーボード操作
- ウィンドウに合わせる表示とズーム
- F5 キーで全画面の発表
- 発表者ノート
- すべてのスライドからテキストを検索
- スライドのテキストをコピー
- 複数のファイルを 1 つのウィンドウのタブで開く
- グラフ、SmartArt、動画は、保存された画像かラベル付きの枠で表示
- 5 種類のテーマ
- 英語、簡体字中国語、日本語の表示
- アカウント、広告、テレメトリなし
- 無料のオープンソース (MIT ライセンス)

### Search terms (7)

- pptx ビューアー
- プレゼンテーション ビューアー
- スライド ビューアー
- pptx 表示
- ppsx ビューアー
- スライドショー
- pptx を開く

### What's new in this version

プレゼンテーションを開き直すと、前回見ていたスライドから表示されます。ファイルは開くとすぐにそのスライドが表示されます。タブを切り替えても最初のスライドに戻らなくなりました。記憶した位置は設定から削除できます。

### Copyright and trademark info

Copyright (c) 2026 Abdulfatah Bahbouh. Released under the MIT License.

## Chinese (Simplified, China), zh-CN (zh-Hans)

### Short title (50 characters or fewer)

LeanSlides

### Short description

用于阅读和放映幻灯片。宏和嵌入的对象不会运行。

### Description

LeanSlides 用于阅读和放映演示文稿文件。它是只读查看器：你可以查看幻灯片、放映幻灯片和复制文字，但不能编辑。

它可以打开 .pptx、.ppsx 和 .potx 文件，以及启用宏的 .pptm、.ppsm 和 .potm 文件。宏、OLE 对象和 ActiveX 控件不会运行，也不会从互联网获取文件链接的任何内容。

当前幻灯片旁边显示幻灯片缩略图。可以用键盘切换幻灯片，让幻灯片适应窗口或放大，按 F5 全屏放映。还可以显示演讲者备注，在所有幻灯片中查找文字，并在一个窗口中以标签页打开多个文件。

图表、SmartArt、视频等对象显示文件中保存的图片。如果没有图片，则显示一个带标签的方框。

提供五种主题。界面语言为英语、简体中文、日语和俄语。无需帐户，没有广告，没有遥测。

LeanSlides 使用 Windows 提供的 Microsoft Edge WebView2 运行时绘制幻灯片。它是免费的开源软件，采用 MIT 许可证。

### Product features

- 打开 .pptx、.ppsx 和 .potx 演示文稿
- 打开启用宏的 .pptm、.ppsm 和 .potm 文件，不运行其中的宏
- 宏、OLE 对象和 ActiveX 控件不会运行
- 不获取文件链接的任何内容
- 幻灯片缩略图和键盘导航
- 适应窗口和缩放
- 按 F5 全屏放映
- 演讲者备注
- 在所有幻灯片中查找文字
- 复制幻灯片中的文字
- 在一个窗口中以标签页打开多个文件
- 图表、SmartArt 和视频显示保存的图片或带标签的方框
- 五种主题
- 界面语言为英语、简体中文、日语和俄语
- 无需帐户，没有广告，没有遥测
- 免费开源 (MIT 许可证)

### Search terms (7)

- pptx 查看器
- 演示文稿查看器
- 幻灯片查看器
- pptx 阅读器
- ppsx 查看器
- 幻灯片放映
- 打开 pptx

### What's new in this version

再次打开演示文稿时，会回到上次离开的那张幻灯片，打开文件后直接显示该幻灯片。切换标签页不再回到第一张幻灯片。记住的位置可以在设置中删除。

### Copyright and trademark info

Copyright (c) 2026 Abdulfatah Bahbouh. Released under the MIT License.

## Chinese (Traditional, Taiwan), zh-TW (zh-Hant)

### Short title (50 characters or fewer)

LeanSlides

### Short description

用於閱讀和播放投影片。巨集和內嵌的物件不會執行。

### Description

LeanSlides 用於閱讀和播放簡報檔案。它是唯讀檢視器：你可以檢視投影片、播放投影片和複製文字，但無法編輯。

它可以開啟 .pptx、.ppsx 和 .potx 檔案，以及啟用巨集的 .pptm、.ppsm 和 .potm 檔案。巨集、OLE 物件和 ActiveX 控制項不會執行，也不會從網際網路擷取檔案連結的任何內容。

目前投影片旁邊會顯示投影片縮圖。可以用鍵盤切換投影片，讓投影片符合視窗大小或放大，按 F5 全螢幕播放。還可以顯示備忘稿，在所有投影片中尋找文字，並在一個視窗中以索引標籤開啟多個檔案。

圖表、SmartArt、影片等物件會顯示檔案中儲存的圖片。如果沒有圖片，則顯示一個有標籤的方框。

提供五種佈景主題。介面語言為英文、簡體中文、日文和俄文。不需要帳戶，沒有廣告，沒有遙測。

LeanSlides 使用 Windows 提供的 Microsoft Edge WebView2 執行階段繪製投影片。它是免費的開放原始碼軟體，採用 MIT 授權。

### Product features

- 開啟 .pptx、.ppsx 和 .potx 簡報
- 開啟啟用巨集的 .pptm、.ppsm 和 .potm 檔案，不執行其中的巨集
- 巨集、OLE 物件和 ActiveX 控制項不會執行
- 不擷取檔案連結的任何內容
- 投影片縮圖和鍵盤操作
- 符合視窗大小和縮放
- 按 F5 全螢幕播放
- 備忘稿
- 在所有投影片中尋找文字
- 複製投影片中的文字
- 在一個視窗中以索引標籤開啟多個檔案
- 圖表、SmartArt 和影片顯示儲存的圖片或有標籤的方框
- 五種佈景主題
- 介面語言為英文、簡體中文、日文和俄文
- 不需要帳戶，沒有廣告，沒有遙測
- 免費的開放原始碼軟體 (MIT 授權)

### Search terms (7)

- pptx 檢視器
- 簡報檢視器
- 投影片檢視器
- pptx 閱讀器
- ppsx 檢視器
- 投影片播放
- 開啟 pptx

### What's new in this version

再次開啟簡報時，會回到上次離開的那張投影片，開啟檔案後直接顯示該投影片。切換索引標籤不會再回到第一張投影片。記住的位置可以在設定中刪除。

### Copyright and trademark info

Copyright (c) 2026 Abdulfatah Bahbouh. Released under the MIT License.
