import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-lg text-sm font-medium transition-[transform,background-color,border-color,color,box-shadow] duration-150 ease-nexo-out active:scale-[0.97] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nexo-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "bg-nexo-primary text-white hover:bg-nexo-primary-hover shadow-sm",
        primary:
          "bg-nexo-primary text-white hover:bg-nexo-primary-hover shadow-sm",
        secondary:
          "bg-slate-100 text-slate-900 hover:bg-slate-200",
        outline:
          "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900",
        ghost:
          "hover:bg-slate-100 hover:text-slate-900 text-slate-600",
        link: "text-nexo-primary underline-offset-4 hover:underline",
        subtleTeal:
          "bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-12 rounded-lg px-6 text-base font-semibold",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === "function") {
        ref(node);
      } else {
        (ref as React.MutableRefObject<T | null>).current = node;
      }
    }
  };
}

type SlotProps = React.HTMLAttributes<HTMLElement> & {
  children?: React.ReactNode;
};

/**
 * Minimal Slot implementation for `asChild`.
 *
 * Renders the single child element instead of its own wrapper, merging the
 * button classes/handlers onto it. This keeps navigation links as real
 * anchors (`<a>`) without nesting a `<button>` inside them.
 */
const Slot = React.forwardRef<HTMLElement, SlotProps>(function Slot(
  { children, ...slotProps },
  forwardedRef
) {
  if (!React.isValidElement(children)) {
    return null;
  }

  const child = children as React.ReactElement<Record<string, unknown>>;
  const childProps = child.props;
  const childRef = (child as unknown as { ref?: React.Ref<HTMLElement> }).ref;

  return React.cloneElement(child, {
    ...slotProps,
    ...childProps,
    className: cn(slotProps.className, childProps.className as string),
    ref: mergeRefs<HTMLElement>(forwardedRef, childRef),
  });
});

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant, size, className }));

    if (asChild) {
      // The child element (usually <Link>) owns the semantics and the `ref`.
      return (
        <Slot ref={ref as React.Ref<HTMLElement>} className={classes} {...props} />
      );
    }

    return (
      <button
        type={type ?? "button"}
        className={classes}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
