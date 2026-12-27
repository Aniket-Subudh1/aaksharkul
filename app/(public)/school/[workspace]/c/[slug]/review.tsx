import { StarIcon } from '@phosphor-icons/react/ssr';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import type { PublicReview } from '@/lib/data/store-public';
import { formatDate, initials } from '@/lib/format';

// Five stars, as many filled as the rating; the number is said in words for a screen reader.
export function Stars({ rating, className = 'size-3.5' }: { rating: number; className?: string }) {
  const filled = Math.round(rating);
  return (
    <span role="img" aria-label={`${filled} out of 5`} className="text-brand inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <StarIcon key={n} weight={n <= filled ? 'fill' : 'regular'} className={className} />
      ))}
    </span>
  );
}

// One review as the page and its panel show it: who, the stars, the day, and the words if there are any.
export function Review({ review }: { review: PublicReview }) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <Avatar className="size-8">
          <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
            {initials(review.name)}
          </AvatarFallback>
        </Avatar>
        <span className="text-[0.9375rem] font-semibold">{review.name}</span>
        <Stars rating={review.rating} />
        <span className="text-muted-foreground ml-auto text-[0.8125rem]">{formatDate(new Date(review.postedAt))}</span>
      </div>
      {review.text && <p className="text-[0.9375rem]">{review.text}</p>}
    </div>
  );
}
