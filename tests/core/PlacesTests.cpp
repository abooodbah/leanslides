// Tests for the remembered places (src/core/Places.h) and the keys a deck's
// place is kept under. Plain checks, as in CoreTests.cpp.

#include "core/Places.h"
#include "core/SlideCore.h"

#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

#include "TestZip.h"

namespace {

namespace core = leanslides::core;
using leanslides::tests::BuildZip;
using leanslides::tests::TestEntry;

int failures = 0;
int checks = 0;

void Expect(bool condition, const std::string& message) {
    ++checks;
    if (!condition) {
        ++failures;
        std::cerr << "FAIL: " << message << '\n';
    }
}

const core::PlaceKeys kFirst{"0123456789abcdef", "00000000000000aa"};
const core::PlaceKeys kSecond{"fedcba9876543210", "00000000000000bb"};

void TestStore() {
    core::PlaceStore store;
    Expect(!store.Get(kFirst), "a deck not seen before has no place");
    Expect(store.Set(kFirst, 6, 100) && store.Get(kFirst) == 6u, "a slide is kept for its deck");
    Expect(!store.Set(kFirst, 6, 101), "the same slide again leaves nothing to write");
    Expect(!store.Set({"not-a-key", ""}, 3, 102) && !store.Set({"0123456789ABCDEF", ""}, 3, 102) &&
               !store.Set({"0123456789abcdef", "a name"}, 3, 102) &&
               !store.Set(kFirst, core::kMaximumPlaceSlide + 1, 102) && store.Get(kFirst) == 6u,
           "a bad key or slide changes nothing");
    store.Set(kSecond, 2, 103);
    store.Set(kFirst, 7, 104);
    Expect(store.Serialize() ==
               "fedcba9876543210\t00000000000000bb\t2\t103\n0123456789abcdef\t00000000000000aa\t7\t104\n",
           "the text has one line per deck, the latest save last");
    store.Clear();
    Expect(store.Size() == 0 && store.Serialize().empty() && !store.Get(kFirst), "clearing forgets every place");
}

void TestFirstSlide() {
    core::PlaceStore store;
    Expect(!store.Set(kFirst, 0, 100) && store.Size() == 0, "a deck that never left its first slide is not recorded");
    store.Set(kFirst, 4, 101);
    Expect(store.Set(kFirst, 0, 102) && store.Get(kFirst) == 0u, "going back to the first slide is remembered");
    store.Set(kFirst, 4, 103);
    const core::PlaceKeys edited{"aaaaaaaaaaaaaaaa", kFirst.name};
    Expect(store.Set(edited, 0, 104) && store.Get(edited) == 0u, "also for an edited deck");
}

void TestEditedDeck() {
    core::PlaceStore store;
    store.Set(kFirst, 6, 100);
    const core::PlaceKeys edited{"aaaaaaaaaaaaaaaa", kFirst.name};
    Expect(store.Get(edited) == 6u, "an edited deck with the same name key opens at its old place");
    Expect(!store.Get({"aaaaaaaaaaaaaaaa", ""}), "without a name key only the content counts");
    Expect(!store.Get({"aaaaaaaaaaaaaaaa", kSecond.name}), "another name is another deck");
    // Two decks that share a name key: each keeps its own place.
    store.Set(edited, 9, 101);
    Expect(store.Get(kFirst) == 6u && store.Get(edited) == 9u, "the same content wins over the same name");
    Expect(store.Get({"bbbbbbbbbbbbbbbb", kFirst.name}) == 9u, "the newest of one name key wins");
    store.Set({"cccccccccccccccc", ""}, 3, 102);
    Expect(!store.Get({"dddddddddddddddd", ""}), "decks without a name key are not mixed up");
}

void TestDamagedText() {
    core::PlaceStore store;
    store.Load(
        "fedcba9876543210\t-\t2\t101\n"
        "junk line\n"
        "0123456789abcdef\t00000000000000aa\t3\t102\n"
        "0123456789abcdef\t00000000000000aa\t4\t103\n"
        "abcdefabcdefabcd\t-\t5\tnot-a-time\n"
        "abcdefabcdefabcd\t-\t-1\t104\n"
        "abcdefabcdefabcd\t-\t100000\t104\n"
        "abcdefabcdefabcd\t-\t4294967297\t104\n"
        "abcdefabcdefabcd\t\t5\t104\n"
        "abcdefabcdefabcd\t-\t5\t104\textra\n");
    Expect(store.Size() == 2 && store.Get(kFirst) == 4u && store.Get({"fedcba9876543210", ""}) == 2u,
           "reading drops bad lines and keeps the last place of a deck");
    const std::string text = store.Serialize();
    core::PlaceStore again;
    again.Load(text);
    Expect(!text.empty() && again.Serialize() == text, "what is written reads back the same");
    for (const std::string& damaged : {std::string("\0\0\0\0", 4), std::string("\xFF\xFE\t\t\t\n\n\t"),
                                       std::string(core::kMaximumPlacesTextBytes * 2, 'a'), text.substr(0, 20)}) {
        again.Load(damaged);
        Expect(again.Size() == 0, "a damaged file remembers nothing");
    }
    // The text is cut at the limit before it is read.
    again.Load(std::string(core::kMaximumPlacesTextBytes, '\n') + text);
    Expect(again.Size() == 0, "text past the limit is ignored");
}

void TestBounded() {
    core::PlaceStore store;
    char key[17] = {};
    for (unsigned deck = 0; deck < core::kMaximumPlaces + 5; ++deck) {
        std::snprintf(key, sizeof key, "%016x", deck);
        store.Set({key, ""}, 1, 1000000000ull + deck);
    }
    Expect(store.Size() == core::kMaximumPlaces && !store.Get({"0000000000000004", ""}) &&
               store.Get({"0000000000000005", ""}) == 1u && store.Get({"00000000000003ec", ""}) == 1u,
           "at most 1,000 decks are kept, the oldest dropped first");
    // Opening an old deck again makes it the newest.
    Expect(store.Set({"0000000000000005", ""}, 1, 2000000000), "a deck opened again is written as the newest");
    store.Set({"ffffffffffffffff", ""}, 1, 2000000001);
    Expect(store.Get({"0000000000000005", ""}) == 1u && !store.Get({"0000000000000006", ""}),
           "so it is not the next to go");
    Expect(store.Serialize().size() < core::kMaximumPlacesTextBytes, "a full store is under the size limit");
}

// A two-slide deck whose text, properties and slides can be changed.
std::string Deck(const std::string& text, const std::string& created, const std::string& creator, int slides = 2) {
    const std::string head = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";
    const std::string relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    std::string types = head + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
        "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
        "<Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/ppt/presentation.xml\" "
        "ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml\"/></Types>";
    std::string ids, rels;
    std::vector<TestEntry> entries;
    entries.push_back({"[Content_Types].xml", types});
    entries.push_back({"_rels/.rels", head + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/"
        "relationships\"><Relationship Id=\"rId1\" Type=\"" + relationships + "/officeDocument\" "
        "Target=\"ppt/presentation.xml\"/></Relationships>"});
    for (int slide = 1; slide <= slides; ++slide) {
        const std::string number = std::to_string(slide);
        ids += "<p:sldId id=\"" + std::to_string(255 + slide) + "\" r:id=\"rId" + number + "\"/>";
        rels += "<Relationship Id=\"rId" + number + "\" Type=\"" + relationships + "/slide\" Target=\"slides/slide" +
                number + ".xml\"/>";
        entries.push_back({"ppt/slides/slide" + number + ".xml", head + "<p:sld xmlns:p=\"http://schemas.openxmlformats"
            ".org/presentationml/2006/main\"><p:cSld name=\"" + text + "\"><p:spTree/></p:cSld></p:sld>"});
    }
    entries.push_back({"ppt/presentation.xml", head + "<p:presentation xmlns:p=\"http://schemas.openxmlformats.org/"
        "presentationml/2006/main\" xmlns:r=\"" + relationships + "\"><p:sldIdLst>" + ids + "</p:sldIdLst>"
        "<p:sldSz cx=\"9144000\" cy=\"6858000\"/></p:presentation>"});
    entries.push_back({"ppt/_rels/presentation.xml.rels", head + "<Relationships xmlns=\"http://schemas.openxmlformats"
        ".org/package/2006/relationships\">" + rels + "</Relationships>"});
    if (!created.empty() || !creator.empty()) {
        entries.push_back({"docProps/core.xml", head + "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/"
            "package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" "
            "xmlns:dcterms=\"http://purl.org/dc/terms/\"><dc:creator>" + creator + "</dc:creator>" +
            (created.empty() ? "" : "<dcterms:created>" + created + "</dcterms:created>") + "</cp:coreProperties>"});
    }
    return BuildZip(entries);
}

core::PlaceKeys KeysOf(const std::string& bytes, const std::string& fileName) {
    const core::OpenResult result = core::OpenPresentationBytes(bytes);
    Expect(result.ok && result.presentation, "the test deck opens");
    return result.presentation ? result.presentation->PlaceKeysFor(fileName) : core::PlaceKeys{};
}

bool IsKey(const std::string& key) {
    return key.size() == 16 && key.find_first_not_of("0123456789abcdef") == std::string::npos;
}

void TestKeys() {
    const std::string when = "2026-03-01T09:00:00Z";
    const core::PlaceKeys keys = KeysOf(Deck("one", when, "Ann"), "talk.pptx");
    Expect(IsKey(keys.content) && IsKey(keys.name) && keys.content != keys.name, "a deck has two keys of 16 digits");
    const core::PlaceKeys same = KeysOf(Deck("one", when, "Ann"), "talk.pptx");
    Expect(IsKey(same.content) && same.content == keys.content && same.name == keys.name,
           "the same deck always has the same keys");
    const core::PlaceKeys renamed = KeysOf(Deck("one", when, "Ann"), "copy of talk.pptx");
    Expect(IsKey(renamed.content) && renamed.content == keys.content && renamed.name != keys.name,
           "a renamed deck keeps its content key");
    const core::PlaceKeys edited = KeysOf(Deck("two", when, "Ann"), "talk.pptx");
    Expect(edited.content != keys.content && IsKey(edited.name) && edited.name == keys.name,
           "an edited deck keeps its name key");
    const core::PlaceKeys other = KeysOf(Deck("two", "2026-04-01T09:00:00Z", "Ann"), "talk.pptx");
    Expect(IsKey(other.name) && other.name != keys.name, "another deck with the same file name has another name key");
    Expect(KeysOf(Deck("two", when, "Ben"), "talk.pptx").name != keys.name || !IsKey(keys.name),
           "and so has one by another author");
    const core::PlaceKeys undated = KeysOf(Deck("one", "", "Ann"), "talk.pptx");
    Expect(IsKey(undated.content) && undated.name.empty(), "a deck that does not say when it was created has no name key");
}

void TestFirstSlideJson() {
    const auto deck = core::OpenPresentationBytes(Deck("one", "", "", 3)).presentation;
    std::string model, code;
    Expect(deck && deck->SlideJson(1, model, code), "the test deck has a second slide");
    if (!deck) return;
    Expect(deck->FirstSlideJson(1) == "{\"slide\":1,\"model\":" + model + "}", "the slide comes with its number");
    Expect(deck->FirstSlideJson(9).rfind("{\"slide\":2,", 0) == 0, "a place past the end is the last slide");
    const auto empty = core::OpenPresentationBytes(Deck("one", "", "", 0)).presentation;
    Expect(empty && empty->FirstSlideJson(0).empty(), "a deck without slides sends none");
}

}  // namespace

int main() {
    TestStore();
    TestFirstSlide();
    TestEditedDeck();
    TestDamagedText();
    TestBounded();
    TestKeys();
    TestFirstSlideJson();
    std::cout << checks << " checks, " << failures << " failed\n";
    return failures == 0 ? 0 : 1;
}
