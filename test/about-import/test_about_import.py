import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))

import about_import as ai


def doc(blocks, cols=16, v=3, **extra):
    return dict(v=v, cols=cols, blocks=blocks, **extra)


def block(id, kind="text", col=1, row=1, w=4, h=2, **extra):
    return dict(id=id, kind=kind, col=col, row=row, w=w, h=h, **extra)


OLD_A = "11111111-1111-1111-1111-111111111111"
NEW_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"


class ConvertDoc(unittest.TestCase):
    def test_preset_cols_are_kept_verbatim(self):
        d = doc([block("a", "schedule", days=["mon"]), block("b", "gallery", col=5, items=[{"file": 7, "label": "x", "href": ""}])], cols=32, pcols=3)
        out = ai.convert_doc(d)
        self.assertEqual(out["cols"], 32)
        self.assertEqual(out["pcols"], 3)
        self.assertEqual(out["blocks"], d["blocks"])

    def test_empty_doc_is_none(self):
        self.assertIsNone(ai.convert_doc(None))
        self.assertIsNone(ai.convert_doc({"cols": 16, "blocks": []}))
        self.assertIsNone(ai.convert_doc("junk"))

    def test_legacy_ten_columns_rescale_to_sixteen(self):
        d = doc([block("a", col=1, row=1, w=10, h=2), block("b", "image", col=6, row=3, w=5, h=3, file=9)], cols=10)
        out = ai.convert_doc(d)
        self.assertEqual(out["cols"], 16)
        a, b = out["blocks"]
        self.assertEqual((a["col"], a["row"], a["w"], a["h"]), (1, 1, 16, 3))
        self.assertEqual((b["col"], b["w"]), (9, 8))
        self.assertEqual(b["file"], 9)
        self.assertFalse(ai.overlaps(a, b))

    def test_unknown_cols_count_as_legacy(self):
        out = ai.convert_doc(doc([block("a", w=10)], cols=12))
        self.assertEqual(out["cols"], 16)
        self.assertEqual(out["blocks"][0]["w"], 16)

    def test_old_span_docs_flow_then_rescale(self):
        d = {"v": 2, "blocks": [{"id": "h", "kind": "heading", "span": 12}, {"id": "s", "kind": "stats", "span": 4}, {"id": "t", "kind": "text", "span": 8, "md": "hi"}]}
        out = ai.convert_doc(d)
        self.assertEqual(out["cols"], 16)
        rects = [(b["col"], b["row"], b["w"], b["h"]) for b in out["blocks"]]
        self.assertEqual(rects[0][:3], (1, 1, 16))
        self.assertEqual(rects[1][0], 1)
        self.assertEqual(rects[2][1], rects[1][1])
        self.assertTrue(all("span" not in b for b in out["blocks"]))
        self.assertEqual(out["blocks"][1]["kind"], "stats")
        for i, x in enumerate(out["blocks"]):
            for y in out["blocks"][i + 1 :]:
                self.assertFalse(ai.overlaps(x, y))

    def test_flow_matches_the_old_server(self):
        laid = ai.flow([{"id": "a", "kind": "panel", "span": 6}, {"id": "b", "kind": "panel", "span": 6}, {"id": "c", "kind": "divider"}])
        self.assertEqual([(b["col"], b["row"], b["w"], b["h"]) for b in laid], [(1, 1, 5, 3), (6, 1, 5, 3), (1, 4, 10, 1)])

    def test_js_round_rounds_half_up(self):
        self.assertEqual(ai.js_round(2.5), 3)
        self.assertEqual(ai.js_round(0.5), 1)


class Slots(unittest.TestCase):
    def test_slots(self):
        self.assertTrue(ai.slots_empty(None))
        self.assertTrue(ai.slots_empty([None, {"cols": 16, "blocks": []}]))
        self.assertFalse(ai.slots_empty([None, doc([block("a")])]))
        out = ai.convert_slots([None, doc([block("a")])])
        self.assertEqual(len(out), 3)
        self.assertIsNone(out[0])
        self.assertIsNone(out[2])

    def test_files(self):
        d = doc([block("a", "image", file=3, bg=4), block("b", "gallery", items=[{"file": 5}, {"file": 0}, "x"])])
        self.assertEqual(ai.doc_files(d), {3, 4, 5})


def old(name, id=OLD_A, idents=(), **kw):
    return dict(id=id, name=name, idents=[list(i) for i in idents], published=kw.get("published"), draft=kw.get("draft"), presets=kw.get("presets"), v1=kw.get("v1", False))


def new(name, id=NEW_A, idents=(), **kw):
    return dict(id=id, name=name, idents=[list(i) for i in idents], published=kw.get("published"), draft=kw.get("draft"), presets=kw.get("presets"))


class Matching(unittest.TestCase):
    def test_by_name(self):
        m, u, c, _ = ai.match_accounts([old("eve")], [new("eve")])
        self.assertEqual([(o["name"], n["name"], how) for o, n, how in m], [("eve", "eve", "name")])

    def test_unmatched_listed(self):
        m, u, c, _ = ai.match_accounts([old("ghost")], [new("eve")])
        self.assertEqual((m, u, c), ([], ["ghost"], []))

    def test_login_follows_a_rename(self):
        m, u, c, _ = ai.match_accounts([old("oldname", idents=[("github", "42")])], [new("newname", idents=[("github", "42")])])
        self.assertEqual([(o["name"], n["name"], how) for o, n, how in m], [("oldname", "newname", "login")])

    def test_same_name_other_login_is_unsafe(self):
        m, u, c, _ = ai.match_accounts([old("eve", idents=[("github", "1")])], [new("eve", idents=[("github", "2")])])
        self.assertEqual(m, [])
        self.assertEqual(c[0][0], "eve")

    def test_name_and_login_disagree(self):
        users = [new("eve", id="a"), new("bob", id="b", idents=[("github", "1")])]
        m, u, c, _ = ai.match_accounts([old("eve", idents=[("github", "1")])], users)
        self.assertEqual(m, [])
        self.assertIn("login is bob", c[0][1])

    def test_name_only_when_old_had_a_login_needs_trust(self):
        m, u, c, unsure = ai.match_accounts([old("alex", idents=[("discord", "9")])], [new("alex")])
        self.assertEqual((m, unsure), ([], ["alex"]))
        m, u, c, unsure = ai.match_accounts([old("alex", idents=[("discord", "9")])], [new("alex")], trust={"alex"})
        self.assertEqual([how for _, _, how in m], ["name, trusted"])
        self.assertEqual(unsure, [])

    def test_two_old_pages_on_one_account(self):
        users = [new("eve", idents=[("github", "1")])]
        page = doc([block("a")])
        m, u, c, _ = ai.match_accounts([old("eve", published=page), old("evie", id="x", idents=[("github", "1")], published=page)], users)
        self.assertEqual(m, [])
        self.assertEqual(sorted(x[0] for x in c), ["eve", "evie"])


class Planning(unittest.TestCase):
    files = {"eve": {9: {"name": "eve", "id": 9, "kind": "image", "mime": "image/webp", "bytes": 10, "created_at": "2026-12-01T00:00:00+00:00"}, 10: {"name": "eve", "id": 10, "kind": "sound", "mime": "audio/mpeg", "bytes": 5, "created_at": "2026-12-01T00:00:00+00:00"}}}

    def page(self):
        return doc([block("a", "image", file=9), block("b", "sound", col=5, file=10), block("c", "schedule", col=9)])

    def test_fill_empty(self):
        p = ai.plan([old("eve", published=self.page())], [new("eve")], self.files, {})
        self.assertEqual(len(p["fill"]), 1)
        f = p["fill"][0]
        self.assertEqual(f["published"]["blocks"][2]["kind"], "schedule")
        keys = {x["id"]: (x["old_key"], x["new_key"]) for x in f["files"]}
        self.assertEqual(keys[9], (f"about/{OLD_A}/9.webp", f"about/{NEW_A}/9.webp"))
        self.assertEqual(keys[10], (f"about/{OLD_A}/10.mp3", f"about/{NEW_A}/10.bin"))
        self.assertEqual(p["kinds_fill"], {"image": 1, "sound": 1, "schedule": 1})

    def test_never_over_a_built_page(self):
        mine = doc([block("z")])
        p = ai.plan([old("eve", published=self.page())], [new("eve", draft=mine)], self.files, {})
        self.assertEqual(p["fill"], [])
        self.assertEqual(p["built"], ["eve"])

    def test_empty_new_page_counts_as_empty(self):
        p = ai.plan([old("eve", published=self.page())], [new("eve", published={"cols": 16, "blocks": []})], self.files, {})
        self.assertEqual(len(p["fill"]), 1)

    def test_second_run_is_done(self):
        page = self.page()
        p = ai.plan([old("eve", published=page)], [new("eve", published=ai.convert_doc(page))], self.files, {})
        self.assertEqual((p["fill"], p["done"]), ([], ["eve"]))

    def test_presets_fill_alone(self):
        slots = [doc([block("p")]), None, None]
        p = ai.plan([old("eve", published=self.page(), presets=slots)], [new("eve", published=doc([block("mine")]))], self.files, {})
        f = p["fill"][0]
        self.assertIsNone(f["published"])
        self.assertEqual(f["presets"][0]["blocks"][0]["id"], "p")

    def test_file_id_clash(self):
        live = {"eve": {9: {"mime": "image/png", "bytes": 1}}}
        p = ai.plan([old("eve", published=self.page())], [new("eve")], self.files, live)
        self.assertEqual(p["fill"], [])
        self.assertIn("file 9", p["conflicts"][0][1])

    def test_same_file_row_is_reused(self):
        live = {"eve": {9: {"mime": "image/webp", "bytes": 10}}}
        p = ai.plan([old("eve", published=self.page())], [new("eve")], self.files, live)
        rows = {x["id"]: x["row"] for x in p["fill"][0]["files"]}
        self.assertEqual(rows, {9: False, 10: True})

    def test_only(self):
        p = ai.plan([old("eve", published=self.page()), old("bob", id="b", published=self.page())], [new("eve"), new("bob", id="c")], self.files, {}, only={"bob"})
        self.assertEqual([f["name"] for f in p["fill"]], ["bob"])

    def test_only_takes_the_new_name(self):
        users = [new("carol", idents=[("google", "7")])]
        p = ai.plan([old("caroline", idents=[("google", "7")], published=self.page())], users, {"caroline": self.files["eve"]}, {}, only={"carol"})
        self.assertEqual([f["old"] for f in p["fill"]], ["caroline"])

    def test_files_know_page_or_presets(self):
        slots = [doc([block("p", "image", file=10)]), None, None]
        p = ai.plan([old("eve", published=self.page(), presets=slots)], [new("eve")], self.files, {})
        flags = {x["id"]: (x["page"], x["presets"]) for x in p["fill"][0]["files"]}
        self.assertEqual(flags, {9: (True, False), 10: (True, True)})

    def test_v1_only_listed(self):
        p = ai.plan([old("eve", v1=True)], [new("eve")], {}, {})
        self.assertEqual(p["v1"], ["eve"])


class Sql(unittest.TestCase):
    def test_quotes(self):
        self.assertEqual(ai.lit("it's"), "'it''s'")
        self.assertEqual(ai.jlit({"md": "it's"}), "'{\"md\":\"it''s\"}'::jsonb")

    def test_one_transaction_and_guards(self):
        f = {"name": "eve", "id": NEW_A, "published": doc([block("a")]), "draft": None, "presets": None, "files": [{"id": 9, "kind": "image", "mime": "image/webp", "bytes": 3, "created_at": "2026-12-01", "row": True}]}
        sql = ai.apply_sql([f])
        self.assertEqual(sql.count("BEGIN;"), 1)
        self.assertEqual(sql.count("COMMIT;"), 1)
        self.assertIn("jsonb_array_length(about_published->'blocks') = 0", sql)
        self.assertIn("jsonb_array_length(about_draft->'blocks') = 0", sql)
        self.assertIn("ON CONFLICT (name, id) DO NOTHING", sql)
        self.assertIn("v.for_page AND EXISTS (SELECT 1 FROM up WHERE page_ok)", sql)
        self.assertNotIn("DELETE", sql.upper())


class Scratch(unittest.TestCase):
    def test_refuses_the_live_db(self):
        class Pg:
            db = "nodentity"

        with self.assertRaises(ai.Halt):
            ai.restore_scratch(None, Pg(), "x", "nodentity", [])
        with self.assertRaises(ai.Halt):
            ai.restore_scratch(None, Pg(), "x", "stream", [])

    def test_scratch_names(self):
        self.assertTrue(ai.scratch_name().startswith(ai.SCRATCH_PREFIX))
        self.assertNotEqual(ai.scratch_name(), ai.scratch_name())


class Maps(unittest.TestCase):
    page = doc([block("a", "schedule", days=["mon"])])

    def test_map_puts_a_page_on_another_name(self):
        p = ai.plan([old("ghost", published=self.page)], [new("ghostly")], {}, {}, maps={"ghost": "ghostly"})
        self.assertEqual([(f["old"], f["name"], f["how"]) for f in p["fill"]], [("ghost", "ghostly", "mapped")])
        self.assertEqual(p["maps"], [("ghost", "ghostly", "fill")])
        self.assertEqual(p["unmatched"], [])

    def test_map_beats_a_login_match(self):
        users = [new("eve", id="a", idents=[("github", "1")]), new("evie", id="b")]
        p = ai.plan([old("eve", idents=[("github", "1")], published=self.page)], users, {}, {}, maps={"eve": "evie"})
        self.assertEqual([f["name"] for f in p["fill"]], ["evie"])

    def test_map_follows_the_empty_rule(self):
        p = ai.plan([old("ghost", published=self.page)], [new("ghostly", draft=doc([block("z")]))], {}, {}, maps={"ghost": "ghostly"})
        self.assertEqual(p["fill"], [])
        self.assertEqual(p["maps"], [("ghost", "ghostly", "already built on the new site, left alone")])

    def test_map_second_run_is_done(self):
        p = ai.plan([old("ghost", published=self.page)], [new("ghostly", published=ai.convert_doc(self.page))], {}, {}, maps={"ghost": "ghostly"})
        self.assertEqual(p["maps"], [("ghost", "ghostly", "already imported")])

    def test_map_to_no_account(self):
        p = ai.plan([old("ghost", published=self.page)], [new("eve")], {}, {}, maps={"ghost": "nobody"})
        self.assertEqual(p["fill"], [])
        self.assertEqual(p["maps"], [("ghost", "nobody", "mapped to nobody, no account of that name")])

    def test_map_of_no_old_page(self):
        p = ai.plan([], [new("eve")], {}, {}, maps={"nope": "eve"})
        self.assertEqual(p["maps"], [("nope", "eve", "no old page of that name")])

    def test_map_onto_a_taken_account_is_unsafe(self):
        users = [new("eve")]
        p = ai.plan([old("eve", published=self.page), old("ghost", id="g", published=self.page)], users, {}, {}, maps={"ghost": "eve"})
        self.assertEqual(p["fill"], [])
        states = {a: state for a, _, state in p["maps"]}
        self.assertIn("would also get the old page of eve", states["ghost"])

    def test_empty_old_page_does_not_block_a_map(self):
        p = ai.plan([old("bob", v1=True), old("ghost", id="g", published=self.page)], [new("bob")], {}, {}, maps={"ghost": "bob"})
        self.assertEqual([f["old"] for f in p["fill"]], ["ghost"])
        self.assertEqual(p["v1"], ["bob"])

    def test_map_shows_login_evidence(self):
        users = [new("spooky", id="s", idents=[("github", "3")]), new("ghostly", id="g", idents=[("github", "9")])]
        p = ai.plan([old("ghost", idents=[("github", "3")], published=self.page)], users, {}, {}, maps={"ghost": "ghostly"})
        self.assertEqual(p["maps"], [("ghost", "ghostly", "fill, login says spooky, different github login")])

    def test_map_of_a_v1_page(self):
        p = ai.plan([old("ghost", v1=True)], [new("ghostly")], {}, {}, maps={"ghost": "ghostly"})
        self.assertEqual(p["maps"], [("ghost", "ghostly", "only a pre-grid v1 page, not imported")])

    def test_parse_maps(self):
        self.assertEqual(ai.parse_maps(["Ghost=Ghostly", "a = b"]), {"ghost": "ghostly", "a": "b"})
        for bad in (["ghost"], ["=x"], ["x="]):
            with self.assertRaises(ai.Halt):
                ai.parse_maps(bad)
        with self.assertRaises(ai.Halt):
            ai.parse_maps(["a=b", "a=c"])
        self.assertEqual(ai.parse_maps(["a=b", "a=b"]), {"a": "b"})


if __name__ == "__main__":
    unittest.main()
