import { Label } from "@/components/ui/label";

/** Label + control + error text. Pass `aria-describedby={`${id}-error`}` on the control when invalid. */
export function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-sm font-semibold text-status-negative">
          {error}
        </p>
      )}
    </div>
  );
}
