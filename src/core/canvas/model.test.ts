import { describe, expect, it } from "vitest";
import {
  fromJsonCanvas,
  migrateLegacy,
  parseBlocks,
  parseInline,
  toggleTask,
  toJsonCanvas,
  type CanvasDoc,
} from "./model";

const doc: CanvasDoc = {
  nodes: [
    {
      id: "t",
      x: 10.4,
      y: 20,
      width: 260,
      height: 120,
      data: { kind: "text", text: "Plan", color: "4" },
    },
    {
      id: "g",
      x: 0,
      y: 0,
      width: 600,
      height: 400,
      data: { kind: "group", label: "SOL" },
    },
    {
      id: "tr",
      x: 300,
      y: 0,
      width: 280,
      height: 150,
      data: { kind: "trade", tradeId: "abc" },
    },
    {
      id: "c",
      x: 300,
      y: 200,
      width: 240,
      height: 130,
      data: { kind: "coin", symbol: "SOLUSDT" },
    },
    {
      id: "i",
      x: 0,
      y: 500,
      width: 100,
      height: 80,
      data: { kind: "image", src: "data:image/png;base64,AAA" },
    },
    {
      id: "p",
      x: 700,
      y: 0,
      width: 290,
      height: 170,
      data: {
        kind: "position",
        positionId: "pos1",
        symbol: "SOL",
        side: "short",
      },
    },
  ],
  edges: [
    {
      id: "e",
      source: "t",
      target: "tr",
      fromSide: "right",
      toSide: "left",
      label: "why",
      toEnd: "arrow",
    },
  ],
  shapes: [
    {
      id: "s",
      kind: "pen",
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ],
      color: "#fff",
      width: 2,
    },
  ],
};

describe("JSON Canvas", () => {
  it("exports valid JSON Canvas: integer geometry, groups first, spec field names", () => {
    const j = toJsonCanvas(doc, { trade: () => "**SOL long** +$12" });
    expect(j.nodes[0]).toMatchObject({ id: "g", type: "group", label: "SOL" });
    expect(j.nodes.find((n) => n.id === "t")).toMatchObject({
      type: "text",
      x: 10,
      text: "Plan",
      color: "4",
    });
    expect(j.nodes.find((n) => n.id === "tr")).toMatchObject({
      type: "text",
      text: "**SOL long** +$12",
      tradeId: "abc",
    });
    expect(j.edges[0]).toEqual({
      id: "e",
      fromNode: "t",
      toNode: "tr",
      fromSide: "right",
      toSide: "left",
      label: "why",
    });
  });
  it("round-trips through export and import", () => {
    const back = fromJsonCanvas(JSON.parse(JSON.stringify(toJsonCanvas(doc))));
    expect(back.nodes.map((n) => n.data.kind).sort()).toEqual([
      "coin",
      "group",
      "image",
      "position",
      "text",
      "trade",
    ]);
    expect(back.nodes.find((x) => x.id === "p")?.data).toEqual({
      kind: "position",
      positionId: "pos1",
      symbol: "SOL",
      side: "short",
      color: undefined,
    });
    expect(back.edges[0]).toMatchObject({
      source: "t",
      target: "tr",
      fromSide: "right",
      label: "why",
    });
    expect(back.shapes).toHaveLength(1);
  });
  it("imports an Obsidian canvas, keeping unknown nodes as text and dropping dangling edges", () => {
    const back = fromJsonCanvas({
      nodes: [
        {
          id: "a",
          type: "file",
          file: "Notes/Idea.md",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        },
        {
          id: "b",
          type: "link",
          url: "https://example.com",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        },
      ],
      edges: [
        { id: "e1", fromNode: "a", toNode: "b" },
        { id: "e2", fromNode: "a", toNode: "missing" },
      ],
    });
    expect(back.nodes[0].data).toEqual({
      kind: "text",
      text: "📎 Notes/Idea.md",
      color: undefined,
    });
    expect(back.nodes[1].data).toMatchObject({
      kind: "text",
      text: "https://example.com",
    });
    expect(back.edges.map((e) => e.id)).toEqual(["e1"]);
  });
  it("turns legacy image shapes into image nodes", () => {
    const m = migrateLegacy([
      {
        id: "img",
        kind: "image",
        src: "data:x",
        color: "#fff",
        width: 0,
        points: [
          { x: 50, y: 60 },
          { x: 10, y: 20 },
        ],
      },
      { id: "p", kind: "pen", color: "#fff", width: 2, points: [] },
    ]);
    expect(m.nodes[0]).toMatchObject({
      x: 10,
      y: 20,
      width: 40,
      height: 40,
      data: { kind: "image" },
    });
    expect(m.shapes.map((s) => s.id)).toEqual(["p"]);
  });
});

describe("markdown-lite", () => {
  it("parses inline marks without producing HTML", () => {
    expect(parseInline("a **b** `c` [d](https://x.io) <script>")).toEqual([
      { t: "text", v: "a " },
      { t: "bold", v: "b" },
      { t: "text", v: " " },
      { t: "code", v: "c" },
      { t: "text", v: " " },
      { t: "link", v: "d", href: "https://x.io" },
      { t: "text", v: " <script>" },
    ]);
  });
  it("parses blocks and toggles tasks", () => {
    const b = parseBlocks(
      "# Plan\n- [ ] wait for retest\n- size 1%\n> invalid below 70",
    );
    expect(b.map((x) => x.t)).toEqual(["h", "task", "li", "quote"]);
    expect(toggleTask("- [ ] a\n- [x] b", 0)).toBe("- [x] a\n- [x] b");
    expect(toggleTask("- [ ] a\n- [x] b", 1)).toBe("- [ ] a\n- [ ] b");
  });
});
