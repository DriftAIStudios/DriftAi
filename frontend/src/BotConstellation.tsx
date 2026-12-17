import { useState } from 'react'
import type { Bot, BotId } from './types.ts'
import { BotIcon, SHORT_ROLE, botStyle } from './ui.tsx'

interface BotConstellationProps {
  bots: Bot[]
  selectedId?: BotId | 'auto'
  onSelect?: (botId: BotId) => void
  compact?: boolean
}

const CENTER = { x: 260, y: 175 }
const RX = 175
const RY = 122

export default function BotConstellation({ bots, selectedId, onSelect, compact = false }: BotConstellationProps) {
  const [hovered, setHovered] = useState<BotId | null>(null)
  const cfo = bots.find(b => b.bot_id === 'cfo_bot')
  const specialists = bots.filter(b => b.bot_id !== 'cfo_bot')
  const activeId = hovered ?? (selectedId && selectedId !== 'auto' ? selectedId : 'cfo_bot')
  const activeBot = bots.find(b => b.bot_id === activeId) ?? cfo

  const nodes = specialists.map((bot, idx) => {
    const angle = (-Math.PI / 2) + (idx * 2 * Math.PI) / specialists.length
    return {
      bot,
      x: CENTER.x + RX * Math.cos(angle),
      y: CENTER.y + RY * Math.sin(angle),
    }
  })

  return (
    <div className="flex flex-col">
      <div className={`relative w-full ${compact ? 'h-[260px]' : 'h-[340px] sm:h-[360px]'}`}>
        <svg
          viewBox="0 0 520 350"
          className="h-full w-full overflow-visible"
          role="img"
          aria-label="Constellation network of Drift's eight-bot advisory board"
        >
          {/* Subtle architectural concentric rings */}
          <ellipse cx={CENTER.x} cy={CENTER.y} rx={RX} ry={RY} fill="none" stroke="var(--line)" strokeWidth="1" strokeDasharray="3 5" />
          <ellipse cx={CENTER.x} cy={CENTER.y} rx={RX * 0.56} ry={RY * 0.56} fill="none" stroke="var(--line)" strokeOpacity="0.6" strokeWidth="1" />

          {/* Connecting hairline spokes + neighbor ring */}
          {nodes.map((n, idx) => {
            const next = nodes[(idx + 1) % nodes.length]
            const isHighlighted = activeId === n.bot.bot_id || activeId === 'cfo_bot'
            return (
              <g key={`lines-${n.bot.bot_id}`}>
                <line
                  x1={n.x}
                  y1={n.y}
                  x2={next.x}
                  y2={next.y}
                  stroke="var(--line)"
                  strokeOpacity="0.55"
                  strokeWidth="1"
                />
                <line
                  x1={CENTER.x}
                  y1={CENTER.y}
                  x2={n.x}
                  y2={n.y}
                  stroke={isHighlighted ? 'var(--brand-accent)' : 'var(--line)'}
                  strokeOpacity={isHighlighted ? (activeId === n.bot.bot_id ? 0.85 : 0.35) : 0.55}
                  strokeWidth={activeId === n.bot.bot_id ? 1.5 : 1}
                  className="transition-all duration-200"
                />
              </g>
            )
          })}

          {/* Specialist orbital nodes */}
          {nodes.map(({ bot, x, y }) => {
            const isActive = activeId === bot.bot_id
            return (
              <g
                key={bot.bot_id}
                transform={`translate(${x}, ${y})`}
                onMouseEnter={() => setHovered(bot.bot_id)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSelect?.(bot.bot_id)}
                className="cursor-pointer"
                style={botStyle(bot)}
              >
                <circle
                  r={isActive ? 28 : 23}
                  fill="var(--surface-2)"
                  stroke={isActive ? 'var(--brand-accent)' : 'var(--rail)'}
                  strokeWidth={isActive ? 1.5 : 1}
                  className="transition-all duration-200"
                />
                <foreignObject x="-11" y="-11" width="22" height="22">
                  <div className="bot flex h-full w-full items-center justify-center">
                    <BotIcon bot={bot} size={17} />
                  </div>
                </foreignObject>
                <text
                  y={38}
                  textAnchor="middle"
                  fill={isActive ? 'var(--ink)' : 'var(--soft)'}
                  fontSize="11"
                  fontWeight={isActive ? 600 : 400}
                  fontFamily="var(--font-mono)"
                  letterSpacing="0.01em"
                >
                  {SHORT_ROLE[bot.bot_id] ?? bot.name}
                </text>
              </g>
            )
          })}

          {/* Center CFO hub node */}
          {cfo && (
            <g
              transform={`translate(${CENTER.x}, ${CENTER.y})`}
              onMouseEnter={() => setHovered(cfo.bot_id)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelect?.(cfo.bot_id)}
              className="cursor-pointer"
              style={botStyle(cfo)}
            >
              <circle
                r={activeId === 'cfo_bot' ? 40 : 35}
                fill="var(--surface-1)"
                stroke="var(--brand-accent)"
                strokeOpacity={activeId === 'cfo_bot' ? 0.9 : 0.4}
                strokeWidth="1.5"
                className="transition-all duration-200"
              />
              <circle r={27} fill="var(--surface-2)" stroke="var(--line)" strokeWidth="1" />
              <foreignObject x="-12" y="-12" width="24" height="24">
                <div className="bot flex h-full w-full items-center justify-center">
                  <BotIcon bot={cfo} size={19} />
                </div>
              </foreignObject>
              <text
                y={52}
                textAnchor="middle"
                fill="var(--ink)"
                fontSize="11"
                fontWeight={600}
                fontFamily="var(--font-mono)"
              >
                VIRTUAL CFO
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* Live readout bar for focused node */}
      {activeBot && (
        <div className="mt-1 flex items-center justify-between gap-4 border-t border-line px-4 py-3 text-xs">
          <div className="min-w-0">
            <span className="font-mono uppercase tracking-[0.06em] text-faint">Selected node · </span>
            <span className="font-medium text-ink">{activeBot.role}</span>
            <p className="mt-0.5 truncate text-soft">{activeBot.focus}</p>
          </div>
          {onSelect && (
            <button
              type="button"
              onClick={() => onSelect(activeBot.bot_id)}
              className="shrink-0 border border-rail bg-surface-2 px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-ink transition-colors hover:border-ink"
            >
              Ask node
            </button>
          )}
        </div>
      )}
    </div>
  )
}
