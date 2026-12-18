import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';
import { Slot } from 'radix-ui';

// Local change from shadcn 4.21.4: a Phosphor duotone icon's 20% layer (`path[opacity]`) is hidden in every
// button; it reads as a smudge, white on a solid fill and grey on a white one. Pills since 12 Nov 2026; since
// 16 Dec 2026 (Swaraloka) the main button is an ink pill and the outline one a white pill on a hairline. Since
// 18 Dec 2026 a finger has 44 px to press: the default size grows, the small ones keep their look and reach past it.
const TOUCH = 'relative pointer-coarse:after:absolute';
const buttonVariants = cva(
  "[&_path[opacity]]:hidden inline-flex shrink-0 items-center justify-center gap-2 rounded-full text-[0.8125rem] font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/88',
        destructive:
          'bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40',
        // Local change from shadcn 4.21.4: no shadow; a white pill on a hairline.
        outline: 'border border-input bg-card text-foreground hover:bg-accent',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'text-foreground/75 hover:bg-foreground/[0.06] hover:text-foreground',
        link: 'text-foreground underline decoration-foreground/25 underline-offset-4 hover:decoration-foreground',
      },
      size: {
        default: 'h-9 px-4 py-1.5 has-[>svg]:px-3.5 pointer-coarse:h-11',
        xs: `h-6 gap-1 px-2.5 text-xs has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3 ${TOUCH} pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-[11px]`,
        sm: `h-8 gap-1.5 px-3 text-xs has-[>svg]:px-2.5 ${TOUCH} pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-[7px]`,
        lg: 'h-11 px-6 text-sm has-[>svg]:px-5',
        icon: `size-9 ${TOUCH} pointer-coarse:after:-inset-[5px]`,
        'icon-xs': `size-6 [&_svg:not([class*='size-'])]:size-3 ${TOUCH} pointer-coarse:after:-inset-[11px]`,
        'icon-sm': `size-8 ${TOUCH} pointer-coarse:after:-inset-[7px]`,
        'icon-lg': `size-10 ${TOUCH} pointer-coarse:after:-inset-[3px]`,
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
