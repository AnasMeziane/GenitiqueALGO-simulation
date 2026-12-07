import { motion } from "motion/react";
import type { CellOrigin } from "../lib/crossoverPlayer";

export const ORIGIN_COLOR: Record<string, string> = {
  p1: "#3b82f6", // parent 1 = blue
  p2: "#fb923c", // parent 2 = orange
  mut: "#c084fc", // mutation = purple
  sa: "#d28e05", // simulated annealing move = amber (ALG_COLOR.simulated_annealing)
  plain: "#22d3ee",
};

export interface GeneCell {
  gene: number | null;
  origin?: CellOrigin | "mut" | "sa" | "plain";
  emphasis?: boolean;
  muted?: boolean;
  struck?: boolean;
}

interface Props {
  cells: GeneCell[];
  size?: "xs" | "sm" | "md" | "lg";
  label?: string;
  sublabel?: string;
  /** inclusive cut range to draw brackets around */
  cut?: [number, number] | null;
  pointer?: number | null;
  pointerColor?: string;
  onHover?: (gene: number | null) => void;
  hovered?: number | null;
  layoutIdPrefix?: string;
  ariaLabel?: string;
  /** key cells by gene value so re-ordering animates genes physically moving */
  keyByGene?: boolean;
}

const SIZES = { xs: "w-[15px] h-6 text-[8.5px]", sm: "w-6 h-7 text-[10px]", md: "w-8 h-9 text-xs", lg: "w-10 h-11 text-sm" };
const CELL = { xs: "15px", sm: "1.5rem", md: "2rem", lg: "2.5rem" };

/** A chromosome drawn as a strip of genes. Each gene is an employee's pickup position in the route. */
export function ChromosomeStrip({ cells, size = "md", label, sublabel, cut, pointer, pointerColor = "#facc15", onHover, hovered, layoutIdPrefix, ariaLabel, keyByGene }: Props) {
  return (
    <div className="flex items-center gap-3" aria-label={ariaLabel ?? label} role="group">
      {label && (
        <div className="w-24 shrink-0 text-right">
          <div className="text-xs font-semibold text-ink-200">{label}</div>
          {sublabel && <div className="text-[11px] text-ink-400 tabular">{sublabel}</div>}
        </div>
      )}
      <div className="relative flex gap-[3px]">
        {cells.map((c, i) => {
          const color = c.origin ? ORIGIN_COLOR[c.origin] : undefined;
          const inCut = cut && i >= cut[0] && i <= cut[1];
          const isHover = hovered != null && c.gene === hovered;
          return (
            <motion.div
              key={keyByGene && c.gene !== null ? `g${c.gene}` : layoutIdPrefix ? `${layoutIdPrefix}-${i}` : i}
              layout
              onMouseEnter={() => onHover?.(c.gene)}
              onMouseLeave={() => onHover?.(null)}
              onFocus={() => onHover?.(c.gene)}
              onBlur={() => onHover?.(null)}
              tabIndex={onHover ? 0 : -1}
              className={`${SIZES[size]} relative grid place-items-center rounded-md font-mono font-semibold tabular select-none`}
              style={{
                background: c.gene === null ? "rgba(91,107,140,0.08)" : color ? `${color}${c.muted ? "22" : "33"}` : "rgba(34,48,79,0.6)",
                border: `1.5px ${c.gene === null ? "dashed" : "solid"} ${c.gene === null ? "rgba(91,107,140,0.35)" : color ?? "rgba(91,107,140,0.4)"}`,
                color: c.muted ? "rgba(195,205,224,0.45)" : "#f1f5f9",
                boxShadow: c.emphasis || isHover ? `0 0 0 2px ${isHover ? "#facc15" : color ?? "#22d3ee"}, 0 0 14px ${isHover ? "#facc15" : color ?? "#22d3ee"}` : undefined,
                outline: inCut ? "1px solid rgba(250,204,21,0.0)" : undefined,
              }}
              initial={false}
              animate={{ scale: c.emphasis ? 1.12 : 1, y: c.emphasis ? -3 : 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 26 }}
              aria-label={c.gene === null ? `position ${i + 1} empty` : `position ${i + 1}: employee ${c.gene}`}
            >
              {c.gene ?? ""}
              {c.struck && <span className="absolute inset-x-1 top-1/2 h-[2px] -rotate-12 bg-bad" />}
            </motion.div>
          );
        })}
        {cut && (
          <motion.div
            layout
            className="pointer-events-none absolute -inset-y-1.5 rounded-lg border-2 border-gold/80"
            style={{ left: `calc(${cut[0]} * (var(--cell) + 3px) - 3px)`, width: `calc(${cut[1] - cut[0] + 1} * (var(--cell) + 3px) + 3px)`, ["--cell" as string]: CELL[size] }}
          />
        )}
        {pointer != null && (
          <motion.div
            className="pointer-events-none absolute -bottom-4 h-0 w-0"
            animate={{ left: `calc(${pointer} * (var(--cell) + 3px) + var(--cell) / 2 - 6px)` }}
            style={{ ["--cell" as string]: CELL[size], borderLeft: "6px solid transparent", borderRight: "6px solid transparent", borderBottom: `9px solid ${pointerColor}` }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
          />
        )}
      </div>
    </div>
  );
}

export function plainCells(genes: number[], origin: GeneCell["origin"] = "plain"): GeneCell[] {
  return genes.map((g) => ({ gene: g, origin }));
}
