interface PartnerLaneFocusProps {
  activeDirection: "ENTRY" | "EXIT";
  disabled?: boolean;
  onSelectEntry: () => void;
  onSelectExit: () => void;
}

/** Presentation only: reflects the current workspace, without owning any operational state. */
export function PartnerLaneFocus({ activeDirection, disabled, onSelectEntry, onSelectExit }: PartnerLaneFocusProps) {
  const options = [
    { direction: "ENTRY", label: "Làn Vào (Cấp vé QR)", select: onSelectEntry },
    { direction: "EXIT", label: "Làn Ra (2 Yếu tố)", select: onSelectExit },
  ] as const;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div role="group" aria-label="Chọn làn đang làm việc" className="grid min-w-0 grid-cols-2 gap-2">
        {options.map(({ direction, label, select }) => {
          const active = activeDirection === direction;
          return (
            <button
              key={direction}
              type="button"
              aria-label={label}
              aria-pressed={active}
              disabled={disabled}
              onClick={select}
              className={`flex min-h-[64px] min-w-0 flex-col items-start justify-center gap-1 whitespace-normal break-words rounded-xl border px-3 py-2 text-left text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action-blue disabled:cursor-not-allowed disabled:opacity-70 ${
                active ? "border-primary-navy bg-primary-navy text-white" : "border-border-strong bg-surface-bg text-text-main"
              }`}
            >
              <span>{label}</span>
              <span aria-hidden="true" className={active ? "text-white/90" : "text-text-secondary"}>
                {active ? "Đang dùng camera" : "Không dùng camera"}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-xs leading-relaxed text-text-secondary">
        Màn hình rộng hiển thị cả hai làn; màn nhỏ chọn làn để thao tác. Chỉ một camera hoạt động theo làn đang chọn; ảnh tạm và thao tác mỗi làn được giữ riêng.
      </p>
    </div>
  );
}
