/** The five places customers write from, as the team sees them on every screen. */
export const CHANNELS = ['facebook', 'instagram', 'whatsapp', 'website', 'youtube'] as const;
export type ChannelKey = (typeof CHANNELS)[number];
export type LeadChannel = ChannelKey | 'manual';
export const CHANNEL_NAME: Record<LeadChannel, string> = {
  facebook: 'Facebook', instagram: 'Instagram', whatsapp: 'WhatsApp', website: 'ওয়েবসাইট', youtube: 'YouTube', manual: 'হাতে যোগ করা',
};

/** Simple marks, not the companies' logos. Each has its own colour and always comes with the name or a label. */
const ICON: Record<LeadChannel, string> = {
  facebook: 'M14 8h3V4h-3a4 4 0 0 0-4 4v3H7v4h3v7h4v-7h3l1-4h-4V8z',
  instagram: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zm5 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm5.5-1.5h.01',
  whatsapp: 'M20 12a8 8 0 0 1-11.8 7L4 20l1.1-4A8 8 0 1 1 20 12zM9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.5-2-1-1 .8a5 5 0 0 1-2.3-2.3l.8-1-1-2L9 8.5z',
  website: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.5 9h17M3.5 15h17M12 3c2.5 2.6 3.5 5.6 3.5 9s-1 6.4-3.5 9c-2.5-2.6-3.5-5.6-3.5-9s1-6.4 3.5-9z',
  youtube: 'M3 8.5A3.5 3.5 0 0 1 6.5 5h11A3.5 3.5 0 0 1 21 8.5v7a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 15.5v-7zM10 9v6l5-3-5-3z',
  manual: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z',
};

export function ChannelIcon({ channel }: { channel: LeadChannel }) {
  return (
    <svg className={`ch-icon ch-${channel}`} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={ICON[channel]} />
    </svg>
  );
}

/** The channel's mark with its name; `short` shows only the mark, with the name for screen readers and on hover. */
export function ChannelTag({ channel, short }: { channel: LeadChannel; short?: boolean }) {
  return (
    <span className={`ch-tag ch-${channel}`} title={CHANNEL_NAME[channel]}>
      <ChannelIcon channel={channel} />
      {short ? <span className="sr">{CHANNEL_NAME[channel]}</span> : CHANNEL_NAME[channel]}
    </span>
  );
}

/** A drop-down to show one channel or all. */
export function ChannelSelect<T extends string>({ value, onChange, options, label = 'মাধ্যম' }: { value: T | ''; onChange: (v: T | '') => void; options: readonly T[]; label?: string }) {
  return (
    <label className="ch-select">
      <span className="sr">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T | '')} aria-label={label}>
        <option value="">সব মাধ্যম</option>
        {options.map((c) => <option key={c} value={c}>{CHANNEL_NAME[c as LeadChannel]}</option>)}
      </select>
    </label>
  );
}
