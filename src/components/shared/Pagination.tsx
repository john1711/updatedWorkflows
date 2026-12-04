import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { PAGE_SIZE_OPTIONS } from '@/lib/constants';

/**
 * Server-side pagination controls. Both workflow and worklist listings page on
 * the API (1-based `page` plus `count`), so this never slices rows itself.
 */
export function Pagination({
  page,
  count,
  totalCount,
  onPageChange,
  onCountChange,
  disabled = false,
}: {
  page: number;
  count: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  onCountChange: (count: number) => void;
  disabled?: boolean;
}) {
  const lastPage = Math.max(1, Math.ceil(totalCount / count));
  const first = totalCount === 0 ? 0 : (page - 1) * count + 1;
  const last = Math.min(page * count, totalCount);

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="type-caption text-muted-foreground">
        {totalCount === 0 ? 'No records' : `${first}–${last} of ${totalCount}`}
      </p>

      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <span className="type-caption text-muted-foreground">Rows</span>
          <Select
            value={String(count)}
            onValueChange={(v) => onCountChange(Number(v))}
            disabled={disabled}
          >
            <SelectTrigger className="h-8 w-[74px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZE_OPTIONS.map((size) => (
                <SelectItem key={size} value={String(size)}>{size}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => onPageChange(page - 1)}
            disabled={disabled || page <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="type-caption min-w-[86px] text-center text-muted-foreground">
            Page {page} of {lastPage}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => onPageChange(page + 1)}
            disabled={disabled || page >= lastPage}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
