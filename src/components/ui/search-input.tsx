import * as React from "react"
import { Search, X } from "lucide-react"

import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

interface SearchInputProps
  extends Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> {
  value: string
  /** Called with the new term on every keystroke, and with "" when cleared. */
  onValueChange: (value: string) => void
  /** Classes for the positioning wrapper — width, flex behaviour, margins. */
  containerClassName?: string
  /** Set false where an empty box should still look filled (rare). */
  clearable?: boolean
}

/**
 * Search box with the magnifier inside the field and a clear (X) button that
 * appears as soon as there is something to clear. Clearing routes through
 * `onValueChange("")`, so whatever a call site does while typing — resetting to
 * page 1, refetching — happens on clear too, and focus returns to the field so
 * the user can keep typing.
 */
export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  (
    { value, onValueChange, className, containerClassName, clearable = true, onKeyDown, ...props },
    ref
  ) => {
    const innerRef = React.useRef<HTMLInputElement>(null)
    React.useImperativeHandle(ref, () => innerRef.current as HTMLInputElement)

    const showClear = clearable && value.length > 0

    const clear = () => {
      onValueChange("")
      innerRef.current?.focus()
    }

    return (
      <div className={cn("relative", containerClassName)}>
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={innerRef}
          type="text"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          onKeyDown={(e) => {
            // Escape empties the box rather than bubbling up and closing the
            // dialog or menu the box happens to sit in.
            if (e.key === "Escape" && showClear) {
              e.preventDefault()
              e.stopPropagation()
              clear()
              return
            }
            onKeyDown?.(e)
          }}
          className={cn("h-9 pl-8", showClear && "pr-8", className)}
          {...props}
        />
        {showClear && (
          <button
            type="button"
            onClick={clear}
            aria-label="Clear search"
            title="Clear search"
            className="absolute right-2 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
    )
  }
)
SearchInput.displayName = "SearchInput"
