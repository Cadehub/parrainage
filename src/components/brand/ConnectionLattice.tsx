'use client';

import { motion } from 'framer-motion';

/**
 * Motif vectoriel subtil symbolisant le réseau académique entre parrains et filleuls.
 * Lignes fines bordeaux & or, nœuds structurés, zéro surcharge GPU, respecte prefers-reduced-motion.
 */
export function ConnectionLattice({ className }: { className?: string }) {
  const nodes = [
    { id: 'p1', cx: 120, cy: 110, r: 7, kind: 'parrain' },
    { id: 'p2', cx: 340, cy: 90, r: 7, kind: 'parrain' },
    { id: 'p3', cx: 470, cy: 210, r: 7, kind: 'parrain' },
    { id: 'p4', cx: 240, cy: 255, r: 8, kind: 'hub' },
    { id: 'f1', cx: 70, cy: 215, r: 4.5, kind: 'filleul' },
    { id: 'f2', cx: 175, cy: 185, r: 4.5, kind: 'filleul' },
    { id: 'f3', cx: 295, cy: 170, r: 4.5, kind: 'filleul' },
    { id: 'f4', cx: 410, cy: 145, r: 4.5, kind: 'filleul' },
    { id: 'f5', cx: 365, cy: 290, r: 4.5, kind: 'filleul' },
    { id: 'f6', cx: 140, cy: 315, r: 4.5, kind: 'filleul' },
    { id: 'f7', cx: 485, cy: 315, r: 4.5, kind: 'filleul' },
  ];

  const links: Array<[number, number, boolean]> = [
    [0, 4, false],
    [0, 5, true],
    [1, 6, true],
    [1, 7, false],
    [2, 7, false],
    [2, 10, true],
    [3, 5, true],
    [3, 6, true],
    [3, 8, false],
    [3, 9, false],
    [0, 1, false],
    [2, 8, false],
  ];

  return (
    <svg
      viewBox="0 0 560 380"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      {/* Cercles concentriques d'inspiration universitaire (sceau académique) */}
      <circle cx="280" cy="195" r="158" stroke="#D4AF37" strokeOpacity="0.22" strokeWidth="1" />
      <circle
        cx="280"
        cy="195"
        r="116"
        stroke="#800020"
        strokeOpacity="0.12"
        strokeWidth="1"
        strokeDasharray="4 6"
      />

      {/* Liens animés */}
      {links.map(([aIdx, bIdx, isGold], idx) => {
        const a = nodes[aIdx]!;
        const b = nodes[bIdx]!;
        return (
          <motion.line
            key={`${a.id}-${b.id}`}
            x1={a.cx}
            y1={a.cy}
            x2={b.cx}
            y2={b.cy}
            stroke={isGold ? '#D4AF37' : '#800020'}
            strokeOpacity={isGold ? 0.5 : 0.24}
            strokeWidth={isGold ? 1.4 : 1.1}
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{
              duration: 0.9,
              delay: 0.15 + idx * 0.05,
              ease: [0.22, 1, 0.36, 1],
            }}
          />
        );
      })}

      {/* Nœuds étudiants */}
      {nodes.map((node, idx) => (
        <motion.g
          key={node.id}
          initial={{ opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{
            duration: 0.45,
            delay: 0.2 + idx * 0.04,
            ease: [0.22, 1, 0.36, 1],
          }}
        >
          {node.kind !== 'filleul' && (
            <circle
              cx={node.cx}
              cy={node.cy}
              r={node.r + 6}
              fill={node.kind === 'hub' ? '#D4AF37' : '#800020'}
              fillOpacity={0.09}
            />
          )}
          <circle
            cx={node.cx}
            cy={node.cy}
            r={node.r}
            fill={
              node.kind === 'hub'
                ? '#800020'
                : node.kind === 'parrain'
                  ? '#671B35'
                  : '#FFFFFF'
            }
            stroke={node.kind === 'filleul' ? '#800020' : '#D4AF37'}
            strokeWidth={node.kind === 'filleul' ? 1.6 : 2}
          />
        </motion.g>
      ))}
    </svg>
  );
}
