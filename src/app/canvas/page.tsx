"use client";

import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, Download, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  CanvasBoard,
  exportBoard,
  importBoard,
} from "@/components/canvas/canvas-board";
import { db, newId, type Board } from "@/storage/db";
import { cn } from "@/lib/utils";

export default function CanvasPage() {
  const boards = useLiveQuery(
    () => db.boards.orderBy("updatedAt").reverse().toArray(),
    [],
    undefined,
  );
  const [activeId, setActiveId] = useState<string>();
  const [menu, setMenu] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // first visit: one empty board
  useEffect(() => {
    if (boards && !boards.length)
      db.boards.put({
        id: newId(),
        name: "Thinking space",
        updatedAt: Date.now(),
        shapes: [],
        nodes: [],
        edges: [],
      });
  }, [boards]);

  const active = boards?.find((b) => b.id === activeId) ?? boards?.[0];

  async function addBoard() {
    const b: Board = {
      id: newId(),
      name: `Board ${(boards?.length ?? 0) + 1}`,
      updatedAt: Date.now(),
      shapes: [],
      nodes: [],
      edges: [],
    };
    await db.boards.put(b);
    setActiveId(b.id);
    setMenu(false);
  }

  return (
    // full-bleed workspace under the app's own padding
    <div className="-mx-4 -mt-4 -mb-10 flex h-[calc(100dvh-3rem)] flex-col lg:-mx-8 lg:-mt-6 lg:h-dvh">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <div className="relative">
          <button
            onClick={() => setMenu((m) => !m)}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium hover:bg-accent"
          >
            {active?.name ?? "…"}{" "}
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>
          {menu && boards && (
            <div className="absolute top-9 left-0 z-50 w-64 rounded-lg border bg-card p-1 shadow-lg">
              {boards.map((b) => (
                <BoardRow
                  key={b.id}
                  board={b}
                  active={b.id === active?.id}
                  onOpen={() => {
                    setActiveId(b.id);
                    setMenu(false);
                  }}
                />
              ))}
              <button
                onClick={addBoard}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Plus className="size-3.5" /> New board
              </button>
            </div>
          )}
        </div>
        <span className="text-xs text-muted-foreground">
          Saved in this browser
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            title="Import a .canvas file (JSON Canvas, e.g. from Obsidian)"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Upload className="size-3.5" /> Import
          </button>
          <div className="relative">
            <button
              disabled={!active}
              onClick={() => setExportOpen((o) => !o)}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Download className="size-3.5" /> Export
            </button>
            {exportOpen && (
              <div className="absolute top-8 right-0 z-50 w-52 rounded-lg border bg-card p-1 shadow-lg">
                <button
                  onClick={() => {
                    setExportOpen(false);
                    window.dispatchEvent(new Event("canvas:export-png"));
                  }}
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                >
                  PNG image
                  <span className="block text-[11px] text-muted-foreground">
                    The whole board, sharp
                  </span>
                </button>
                <button
                  onClick={async () => {
                    setExportOpen(false);
                    // read the saved copy, so a just-made edit is included once autosave has run
                    await new Promise((r) => setTimeout(r, 450));
                    const b = active && (await db.boards.get(active.id));
                    if (b) exportBoard(b);
                  }}
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                >
                  .canvas file
                  <span className="block text-[11px] text-muted-foreground">
                    JSON Canvas, opens in Obsidian
                  </span>
                </button>
              </div>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".canvas,application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                setActiveId(await importBoard(f));
                toast.success(`Imported ${f.name}`);
              } catch (err) {
                toast.error(
                  `Not a valid canvas file: ${(err as Error).message.slice(0, 100)}`,
                );
              }
            }}
          />
        </div>
      </div>
      <div
        className="min-h-0 flex-1"
        onClick={() => {
          if (menu) setMenu(false);
          if (exportOpen) setExportOpen(false);
        }}
      >
        {active && <CanvasBoard key={active.id} board={active} />}
      </div>
    </div>
  );
}

function BoardRow({
  board,
  active,
  onOpen,
}: {
  board: Board;
  active: boolean;
  onOpen: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(board.name);
  const save = () => {
    setEditing(false);
    if (name.trim() && name !== board.name)
      db.boards.update(board.id, { name: name.trim() });
  };
  return (
    <div
      className={cn(
        "group flex items-center gap-1 rounded-md px-2 py-1.5 text-sm",
        active ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      {editing ? (
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") save();
          }}
          className="min-w-0 flex-1 bg-transparent outline-none"
        />
      ) : (
        <button
          onClick={onOpen}
          onDoubleClick={() => setEditing(true)}
          title="Double-click to rename"
          className="min-w-0 flex-1 truncate text-left"
        >
          {board.name}
        </button>
      )}
      <span className="text-[11px] text-muted-foreground">
        {(board.nodes?.length ?? 0) || ""}
      </span>
      <button
        title="Delete board"
        className="opacity-0 group-hover:opacity-100"
        onClick={() => {
          if (confirm(`Delete "${board.name}"? This can't be undone.`))
            db.boards.delete(board.id);
        }}
      >
        <Trash2 className="size-3.5 text-muted-foreground" />
      </button>
    </div>
  );
}
