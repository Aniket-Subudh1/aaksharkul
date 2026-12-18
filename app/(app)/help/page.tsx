import type { Metadata } from 'next';
import { connection } from 'next/server';
import { EnvelopeSimpleIcon, WhatsappLogoIcon } from '@phosphor-icons/react/ssr';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { getHelp } from '@/lib/data/brand';

export const metadata: Metadata = { title: 'Help' };

// M20 (SMP-11, §4.8): from the account menu, who to ask in this workspace, each a link.
export default async function HelpPage() {
  await connection();
  const help = await getHelp();
  const ways = [
    help.email && { href: `mailto:${help.email}`, label: help.email, icon: EnvelopeSimpleIcon, kind: 'E-mail' },
    help.whatsapp && {
      href: `https://wa.me/${help.whatsapp.replace(/\D/g, '')}`,
      label: help.whatsapp,
      icon: WhatsappLogoIcon,
      kind: 'WhatsApp',
    },
  ].filter((way) => way !== null && way !== '');
  return (
    <PageHeader icon={<PageIcon name="notifications" />} title="Help" description={`Questions about ${help.name}?`}>
      <ul className="surface grid divide-y p-2">
        {ways.length === 0 && <li className="text-muted-foreground p-4 text-sm">No contact is set yet.</li>}
        {ways.map((way) => (
          <li key={way.kind}>
            <a
              href={way.href}
              target={way.kind === 'WhatsApp' ? '_blank' : undefined}
              rel="noreferrer"
              className="hover:bg-muted/60 flex min-h-11 items-center gap-3 rounded-xl px-3 py-3 transition-colors"
            >
              <way.icon className="text-brand-ink size-5 shrink-0" />
              <span className="grid min-w-0">
                <span className="text-muted-foreground text-[0.8125rem]">{way.kind}</span>
                <span className="truncate font-medium">{way.label}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </PageHeader>
  );
}
