"use client";
import { useNote } from "@/lib/feedback";
import { useEffect, useMemo, useRef, useState } from "react";
import { type RecipeSection, api, errorText, fileToSend, type Draft, type Frozen, type Effort, type Ingredient, type Recipe } from "@/lib/client";
import { freezerMatch } from "@/lib/week";
import { norm } from "@/lib/words";
import { Alert, BrandBar, Button, Check, ConfirmSheet, EmptyState, Group, Held, IconButton, INPUT, MoreMenu, Row, Segmented, Sheet, TopBar, useSwipe } from "./ui";

import { Icon } from "./icons";
const EFFORT: Record<Effort, string> = { quick: "Quick", regular: "Regular" };
const FOR = { everyone: "Everyone", kids: "Kids' dinner", adults: "Grown-ups" } as const;

/** "Quick · 25 minutes · Kids' dinner". */
/** `kind`: false where a header already says quick or regular (Meals), so a dessert doesn't read "Regular". */
export function summary(r: Pick<Recipe, "effort" | "minutes" | "for" | "makeAhead">, long = false, kind = true) {
  return [kind && EFFORT[r.effort], r.minutes && (long ? `${r.minutes} minutes` : `${r.minutes} min`), r.for !== "everyone" && FOR[r.for], r.makeAhead && "Make ahead"].filter(Boolean).join(" · ");
}

/** Shown wherever a recipe has no ingredients yet (Nov 3), so a typed idea reads as unfinished, not empty. */
const NO_INGREDIENTS = "No ingredients yet · Add them";

type Opens = { onOpen: (r: Recipe) => void };

/** A recipe in the collection: tap to open it. */
function RecipeRow({ r, onOpen }: { r: Recipe } & Opens) {
  // Only what needs doing (Sam, Nov 10: no minutes or labels under rows); the rest is on the recipe's page.
  return <Row title={r.name} subtitle={r.ingredients.length ? undefined : NO_INGREDIENTS} onClick={() => onOpen(r)} />;
}

/** A few of a group, and the rest one tap away, so the list stays short. */
function Some({ header, items, onOpen }: { header: string; items: Recipe[] } & Opens) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <Group header={header} aside={items.length > 6 ? <button type="button" className="relative -my-1 -mr-2 inline-flex items-center px-2 py-1 t-foot font-semibold text-accent before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']" onClick={() => setAll(!all)}>{all ? "Fewer" : `All ${items.length}`}</button> : undefined}>
      {(all ? items : items.slice(0, 6)).map((r) => <RecipeRow key={r.id} r={r} onOpen={onOpen} />)}
    </Group>
  );
}

const NO_FREEZER: Frozen[] = []; // one empty list, so the lists below aren't worked out again on every draw
const byName = (a: Recipe, b: Recipe) => a.name.localeCompare(b.name);

/** The Recipes tab: her collection by kind, each kind opening to all of it. */
export function RecipesScreen({ recipes, onOpen, onAdd, freezer = NO_FREEZER }: {
  recipes: Recipe[] | null; freezer?: Frozen[]; onAdd: () => void;
} & Opens) {
  // Every recipe shows (Nov 14: "Stop suggesting" went with suggestions; hidden ones are back). Worked out once per change.
  const lists = useMemo(() => {
    const all = [...(recipes ?? [])].sort(byName);
    const frozen = freezer.map((f) => f.item);
    const fromFreezer = all.filter((r) => r.for !== "kids" && frozen.some((f) => [r.protein, ...r.ingredients.map((i) => i.item)].some((it) => it && freezerMatch(f, it))))
      .sort((a, b) => (a.effort === b.effort ? byName(a, b) : a.effort === "quick" ? -1 : 1));
    return {
      fromFreezer,
      favorites: all.filter((r) => (r.rating ?? 0) >= 3),
      quick: all.filter((r) => r.effort === "quick" && r.for !== "kids"),
      regular: all.filter((r) => r.effort === "regular" && r.for !== "kids"),
      kids: all.filter((r) => r.for === "kids"),
    };
  }, [recipes, freezer]);
  return (
    <div className="space-y-6">
      {/* Add recipe pinned in the top bar, the same pill as Add on Shop and List (Sam, Nov 19). */}
      <BrandBar below={recipes?.length ? (
        <button type="button" onClick={onAdd} className="relative flex h-[52px] w-full items-center rounded-full bg-card pl-5 pr-14 text-left active:bg-sunk">
          <span className="t-body text-muted">Add recipe</span>
          <span aria-hidden className="absolute right-1 top-1 inline-flex size-11 items-center justify-center rounded-full text-muted"><Icon name="plus" className="size-6" strokeWidth={2} /></span>
        </button>
      ) : undefined} />
      <h1 className="sr-only">Recipes</h1>
      {!recipes ? <Held groups={[1, 5, 4]} /> : !recipes.length ? (
        <EmptyState icon="book" title="No recipes yet" action={<Button onClick={onAdd} icon="plus">Add recipe</Button>} />
      ) : (
        <>
          <Some header="From the freezer" items={lists.fromFreezer} onOpen={onOpen} />
          <Some header="Favorites" items={lists.favorites} onOpen={onOpen} />
          <Some header="Quick" items={lists.quick} onOpen={onOpen} />
          <Some header="Regular" items={lists.regular} onOpen={onOpen} />
          <Some header="Kids' dinners" items={lists.kids} onOpen={onOpen} />
        </>
      )}
    </div>
  );
}

/** A recipe (drill-in from Recipes or the week): what it is, what's in it, how it's made, and her one-tap corrections. */
export function RecipeScreen({ r, onBack, backLabel, onEdit, planned, onAddToWeek, onSection }: {
  r: Recipe; onBack: () => void; backLabel: string; onEdit: () => void;
  /** An ingredient moved between Fresh and Pantry (Nov 16). */
  onSection?: (item: string, section: RecipeSection) => void;
  /** It's one of this week's dinners: its groceries went on the list when it was planned. */
  planned?: boolean;
  /**
   * Puts it on the plan with its groceries, as Add a meal does (absent for snacks and sauces, never planned): at once,
   * saved behind it (Nov 11: no "Adding…"); one that fails comes back off, and the alert says why.
   */
  onAddToWeek?: () => void;
}) {
  useNote("screen", "Recipe", r.name);
  const screen = useRef<HTMLDivElement>(null);
  useSwipe(screen, { onRight: onBack }); // swipe right to go back
  useEffect(() => {
    // Keep the screen awake while cooking, where the browser allows it.
    // A lock that arrives after the recipe is closed is let go at once, and an old one before a new one (Nov 19: none left held).
    let lock: { release: () => Promise<void> } | null = null;
    let gone = false;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    const take = () => {
      if (document.visibilityState !== "visible" || !nav.wakeLock) return;
      lock?.release().catch(() => {});
      lock = null;
      nav.wakeLock.request("screen").then((l) => {
        if (gone) { l.release().catch(() => {}); return; }
        lock?.release().catch(() => {});
        lock = l;
      }, () => {});
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => { gone = true; document.removeEventListener("visibilitychange", take); lock?.release().catch(() => {}); };
  }, []);
  const fresh = r.ingredients.filter((i) => i.section === "fresh"), frozen = r.ingredients.filter((i) => i.section === "freezer");
  const rest = r.ingredients.filter((i) => i.section !== "fresh" && i.section !== "freezer");
  // An ingredient's row: its line, and with moving allowed, a ⋯ as on List (Sam, Nov 17) to move it to Fresh, Freezer or Pantry.
  const line = (i: Ingredient, n: number) => (
    <div key={n} className="flex min-h-[3.25rem] items-center gap-2 pl-4 pr-2">
      <span className="min-w-0 flex-1 py-3 t-body">{i.line}</span>
      {onSection && (
        <MoreMenu label={`More for ${i.item}`} title={i.item} onPick={(sec) => onSection(i.item, sec as RecipeSection)}
          options={[
            { value: "fresh", label: "Move to Fresh", off: i.section === "fresh" },
            { value: "freezer", label: "Move to Freezer", off: i.section === "freezer" },
            { value: "pantry", label: "Move to Pantry", off: i.section !== "fresh" && i.section !== "freezer" },
          ]} />
      )}
    </div>
  );
  // A source that only looks like a link (a typo, a space) shows as written rather than breaking the page (Nov 19).
  const site = (() => { try { return /^https?:\/\//.test(r.source) ? new URL(r.source).hostname.replace(/^www\./, "") : ""; } catch { return ""; } })();
  const link = site ? r.source : "";
  return (
    <div ref={screen} className="sm-screen-in space-y-6">
      <TopBar title={r.name} subtitle={[summary(r, true), r.serves && `Serves ${r.serves}`].filter(Boolean).join(" · ")} onBack={onBack} backLabel={backLabel}
        trailing={<IconButton icon="pencil" label="Edit" onClick={onEdit} />} />
      {planned && <p className="t-sub px-1 text-muted">On the plan.</p>}
      {/* Groceries go on through the plan only (Sam, Nov 14: Add to the list was a second way in, with its own rules). */}
      {!planned && onAddToWeek && <Button onClick={onAddToWeek} icon="calendarPlus" className="w-full">Add to the plan</Button>}
      {r.ingredients.length ? (
        <>
          {/* Moving an ingredient between Fresh, Freezer and Pantry (Robin, Nov 15: cashews landed in Fresh), from its ⋯. */}
          {fresh.length > 0 && <Group header="Fresh">{fresh.map(line)}</Group>}
          {frozen.length > 0 && <Group header="Freezer">{frozen.map(line)}</Group>}
          {rest.length > 0 && <Group header="Pantry">{rest.map(line)}</Group>}
        </>
      ) : (
        <Group><Row icon="pencil" title="No ingredients yet" value="Add them" onClick={onEdit} /></Group>
      )}
      {r.steps.length > 0 && (
        <Group header="Steps" inset>
          {r.steps.map((s, n) => <Row key={n} lead={<span className="t-sub w-6 shrink-0 text-center font-semibold text-muted tabular-nums">{n + 1}</span>} title={<span className="font-normal">{s}</span>} />)}
        </Group>
      )}
      {r.notes && <Group header="Notes"><p className="t-sub whitespace-pre-line px-4 py-3">{r.notes}</p></Group>}
      {(r.tags.length > 0 || r.source) && (
        <Group>
          {r.tags.length > 0 && <Row title="Tags" value={r.tags.join(", ")} />}
          {link ? <Row title="Where it's from" value={site} accessory="external" href={link} /> : r.source && <Row title="Where it's from" value={/^(?:img|pxl|dsc|dcim|photo|image|screenshot)[_ -]?\d/i.test(r.source) ? "Photo" : r.source} />}
        </Group>
      )}
    </div>
  );
}

// ---- adding and editing

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block space-y-1.5"><span className="t-foot px-4 font-semibold text-muted">{label}</span>{children}</label>;
}

const draftOf = (r: Recipe): Draft => ({ ...r, ingredients: r.ingredients.map((i) => i.line) });

/** The recipe as it will be saved, every part hers to fix. Also how a saved recipe is edited. */
function Editor({ d, onChange }: { d: Draft; onChange: (d: Draft) => void }) {
  const set = (p: Partial<Draft>) => onChange({ ...d, ...p });
  const n = (s: string) => { const v = parseInt(s, 10); return Number.isFinite(v) && v > 0 ? v : null; };
  return (
    <div className="space-y-4">
      <Field label="Name"><input className={INPUT} value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="Turkey chili" /></Field>
      <Segmented label="How long it takes" value={d.effort} onChange={(effort) => set({ effort })} options={[{ value: "quick", label: "Quick" }, { value: "regular", label: "Regular" }]} />
      <div className="flex gap-3">
        <Field label="Minutes"><input className={INPUT} inputMode="numeric" value={d.minutes ?? ""} onChange={(e) => set({ minutes: n(e.target.value) })} placeholder="—" /></Field>
        <Field label="Serves"><input className={INPUT} inputMode="numeric" value={d.serves ?? ""} onChange={(e) => set({ serves: n(e.target.value) })} placeholder="—" /></Field>
      </div>
      <Segmented label="Who it's for" value={d.for} onChange={(f) => set({ for: f })} options={[{ value: "everyone", label: "Everyone" }, { value: "kids", label: "Kids" }, { value: "adults", label: "Grown-ups" }]} />
      <Group><Row lead={<Check on={d.makeAhead} />} title="Can be made ahead" role="checkbox" checked={d.makeAhead} onClick={() => set({ makeAhead: !d.makeAhead })} /></Group>
      <Field label="Ingredients, one per line"><textarea className={`${INPUT} min-h-40 resize-none`} value={d.ingredients.join("\n")} onChange={(e) => set({ ingredients: e.target.value.split("\n") })} placeholder={"1 lb ground turkey\n1 onion"} /></Field>
      <Field label="Steps, one per line"><textarea className={`${INPUT} min-h-32 resize-none`} value={d.steps.join("\n")} onChange={(e) => set({ steps: e.target.value.split("\n") })} placeholder="Optional" /></Field>
      <Field label="Tags"><input className={INPUT} value={d.tags.join(", ")} onChange={(e) => set({ tags: e.target.value.split(",").map((t) => t.trimStart()) })} placeholder="tacos, one-pan" /></Field>
      <Field label="Notes"><textarea className={`${INPUT} min-h-20 resize-none`} value={d.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Double the spice for Sam" /></Field>
    </div>
  );
}

const tidy = (d: Draft): Draft => ({ ...d, ingredients: d.ingredients.filter((l) => l.trim()), steps: d.steps.filter((s) => s.trim()), tags: d.tags.map((t) => t.trim()).filter(Boolean) });

/** Editing a saved recipe. Save closes it at once (Nov 11: no "Saving…"); if the save fails it opens again with `initial`. */
export function EditSheet({ r, initial, onSave, onDelete, onClose }: { r: Recipe; initial?: Draft; onSave: (d: Draft) => void; onDelete: () => void; onClose: () => void }) {
  const [d, setD] = useState(() => initial ?? draftOf(r));
  const [deleting, setDeleting] = useState(false); // Delete asks first (Nov 14)
  return (
    <Sheet label={`Edit ${r.name}`} title="Edit" onClose={onClose}
      footer={<Button className="w-full" disabled={!d.name.trim()} onClick={() => onSave(tidy(d))}>Save</Button>}>
      <Editor d={d} onChange={setD} />
      <Button variant="plain" className="mt-4 w-full !text-alert" onClick={() => setDeleting(true)}>Delete recipe</Button>
      <ConfirmSheet open={deleting} title={`Delete ${r.name}?`} confirm="Delete" danger
        message="It comes off your recipes, and off the plan if it's there."
        onConfirm={() => { setDeleting(false); onDelete(); }} onCancel={() => setDeleting(false)} />
    </Sheet>
  );
}

export type AddStep = Step;
type Step = { at: "choose" } | { at: "link" } | { at: "text" } | { at: "pick"; found: Draft[] } | { at: "review"; d: Draft };

/**
 * Add recipes: from a link or typed in. Simmer reads it and shows what it found; nothing is saved until she says so.
 * One recipe goes straight to its review page; a list (her meal ideas) gets a checkbox each.
 */
export function AddRecipesSheet({ recipes, initial, onSave, onClose }: {
  recipes: Recipe[]; initial?: Step;
  /** Save: the sheet closes at once and the recipes show straight away; `step` is where to open again if it fails. */
  onSave: (ds: Draft[], duplicates: "skip" | "replace" | undefined, step: Step) => void; onClose: () => void;
}) {
  const [step, setStep] = useState<Step>(initial ?? { at: "choose" });
  const [link, setLink] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<number>>(() => (initial?.at === "pick" ? new Set(initial.found.map((_, i) => i)) : new Set()));
  const [dup, setDup] = useState<"both" | "replace">("replace");
  const twin = (name: string) => recipes.find((r) => norm(r.name) === norm(name));

  const photo = useRef<HTMLInputElement>(null), files = useRef<HTMLInputElement>(null);
  // Only the latest reading counts (Nov 19): an answer to an earlier pick, or one that comes after Back, is dropped.
  const asked = useRef(0);
  async function pick(f: File | undefined) {
    if (!f) return;
    const n = ++asked.current;
    setBusy(true); setError(null);
    let file;
    try { file = await fileToSend(f); } catch (e) { if (n === asked.current) { setError(errorText(e)); setBusy(false); } return; }
    if (n === asked.current) await read({ file });
  }
  async function read(from: Parameters<typeof api.readRecipe>[0]) {
    const n = ++asked.current;
    setBusy(true); setError(null);
    try {
      const { found } = await api.readRecipe(from);
      if (n !== asked.current) return;
      if (found.length === 1) setStep({ at: "review", d: found[0] });
      else { setPicked(new Set(found.flatMap((d, i) => (twin(d.name) ? [] : [i])))); setStep({ at: "pick", found }); }
    } catch (e) { if (n === asked.current) setError(errorText(e)); }
    if (n === asked.current) setBusy(false);
  }
  // Saved behind the scenes (Nov 11: always responsive): the sheet closes and the recipe shows at once.
  const save = (ds: Draft[], duplicates: "skip" | "replace" | undefined) => onSave(ds.map(tidy), duplicates, step);

  const back = step.at === "choose" ? undefined : () => { setError(null); setStep({ at: "choose" }); };
  let body: React.ReactNode, footer: React.ReactNode = null;
  if (step.at === "choose") {
    body = (
      <Group inset>
        <Row icon="link" title="From a link" onClick={() => setStep({ at: "link" })} />
        <Row icon="camera" title="From a photo" onClick={() => photo.current?.click()} />
        <Row icon="book" title="From my files" onClick={() => files.current?.click()} />
        <Row icon="pencil" title="Type it in" onClick={() => setStep({ at: "text" })} />
      </Group>
    );
    // Reading a photo or a file: the shimmer, as every first load looks (Nov 11: no "Reading it…").
    if (busy) body = <Held groups={[4]} label="Reading the recipe" />;
  } else if (step.at === "link") {
    body = <>
      <Field label="Link to the recipe"><input className={INPUT} type="url" inputMode="url" autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste the link" /></Field>
      {busy && <Held groups={[4]} label="Reading the recipe" />}
    </>;
    footer = <Button className="w-full" disabled={busy} onClick={() => { if (link.trim()) read({ link }); }}>Next</Button>;
  } else if (step.at === "text") {
    body = (
      <Field label="The recipe, or a list of meal ideas">
        <textarea className={`${INPUT} min-h-56 resize-none`} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste or type a recipe" />
      </Field>
    );
    if (busy) body = <Held groups={[4]} label="Reading the recipe" />;
    footer = <Button className="w-full" disabled={busy} onClick={() => { if (text.trim()) read({ text }); }}>Next</Button>;
  } else if (step.at === "pick") {
    const flip = (i: number) => setPicked((s) => { const t = new Set(s); if (t.has(i)) t.delete(i); else t.add(i); return t; });
    body = (
      <Group header={`Found ${step.found.length}`}>
        {step.found.map((d, i) => (
          <Row key={i} lead={<Check on={picked.has(i)} />} title={d.name} subtitle={twin(d.name) ? "Already in your collection" : undefined} role="checkbox" checked={picked.has(i)} onClick={() => flip(i)} />
        ))}
      </Group>
    );
    footer = <Button className="w-full" disabled={busy || !picked.size} onClick={() => save(step.found.filter((_, i) => picked.has(i)), "skip")}>{`Save ${picked.size}`}</Button>;
  } else {
    const t = twin(step.d.name);
    body = (
      <div className="space-y-4">
        {t && (
          <div className="space-y-3">
            <p className="px-4 t-foot text-muted">You already have {t.name}.</p>
            <Segmented label="Already in your collection" value={dup} onChange={setDup} options={[{ value: "replace", label: "Replace it" }, { value: "both", label: "Keep both" }]} />
          </div>
        )}
        <Editor d={step.d} onChange={(d) => setStep({ at: "review", d })} />
      </div>
    );
    footer = <Button className="w-full" disabled={busy || !step.d.name.trim()} onClick={() => save([step.d], t && dup === "replace" ? "replace" : undefined)}>Save</Button>;
  }
  return (
    <Sheet label="Add recipe" title="Add recipe" onClose={onClose} footer={footer}>
      <div className="space-y-4 pb-2">
        {back && <button type="button" aria-label="Back to Add recipe" disabled={busy} className="relative -ml-2 -mt-2 inline-flex min-h-11 items-center gap-1 rounded-full px-2 t-sub font-semibold text-accent active:bg-sunk disabled:opacity-40" onClick={back}><Icon name="left" className="size-4" strokeWidth={2} />Back</button>}
        {body}
        <input ref={photo} type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={files} type="file" accept="application/pdf,image/*,text/plain,.pdf,.txt" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <Alert open={Boolean(error)} title="That didn't go through" message={error ?? ""} onClose={() => setError(null)} />
    </Sheet>
  );
}
