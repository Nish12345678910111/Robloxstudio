import { useEffect, useMemo, useRef, useState } from "react";

function normalizeOption(option, index) {
  if (option && typeof option === "object") {
    const value = String(option.value ?? "");
    const label = String(option.label ?? value);
    return { key: `${value}-${index}`, value, label, searchText: `${label} ${option.searchText || value}`.toLowerCase() };
  }
  const value = String(option ?? "");
  return { key: `${value}-${index}`, value, label: value, searchText: value.toLowerCase() };
}

export default function ToolSelectPopup({
  id,
  value,
  options = [],
  onChange,
  disabled = false,
  placeholder = "Choose an option",
  searchPlaceholder = "Search options…",
  ariaLabel = "Choose an option",
  className = "",
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const openingDirectionRef = useRef(1);
  const listId = `${id}-options`;
  const selectedValue = String(value ?? "");
  const normalizedOptions = useMemo(() => options.map(normalizeOption), [options]);
  const visibleOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? normalizedOptions.filter(option => option.searchText.includes(needle)) : normalizedOptions;
  }, [normalizedOptions, query]);
  const selectedOption = normalizedOptions.find(option => option.value === selectedValue);
  const safeActiveIndex = visibleOptions.length ? Math.min(activeIndex, visibleOptions.length - 1) : -1;

  useEffect(() => {
    if (!open) return undefined;
    const target = searchRef.current || listRef.current;
    target?.focus();
    const closeOutside = event => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = event => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const selectedIndex = visibleOptions.findIndex(option => option.value === selectedValue);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : openingDirectionRef.current < 0 ? Math.max(visibleOptions.length - 1, 0) : 0);
    openingDirectionRef.current = 1;
  }, [open, selectedValue, visibleOptions]);

  useEffect(() => {
    if (safeActiveIndex < 0) return;
    listRef.current?.querySelector(`[data-option-index="${safeActiveIndex}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [safeActiveIndex]);

  const openPopup = direction => {
    if (disabled) return;
    openingDirectionRef.current = direction;
    const selectedIndex = visibleOptions.findIndex(option => option.value === selectedValue);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : direction < 0 ? Math.max(visibleOptions.length - 1, 0) : 0);
    setQuery("");
    setOpen(true);
  };
  const closePopup = restoreFocus => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) triggerRef.current?.focus();
  };
  const selectOption = option => {
    if (!option) return;
    onChange?.(option.value);
    closePopup(true);
  };
  const moveActive = direction => {
    if (!visibleOptions.length) return;
    setActiveIndex(current => {
      const index = safeActiveIndex < 0 ? 0 : safeActiveIndex;
      return (index + direction + visibleOptions.length) % visibleOptions.length;
    });
  };
  const handlePopupKeyDown = event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePopup(true);
    }
    if (event.target !== searchRef.current) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      selectOption(visibleOptions[safeActiveIndex]);
    }
  };

  return <div className={`nd-select-popup${className ? ` ${className}` : ""}`} ref={rootRef}>
    <button
      type="button"
      id={id}
      ref={triggerRef}
      className="nd-select-popup-trigger"
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={listId}
      disabled={disabled}
      onClick={() => open ? closePopup(false) : openPopup(1)}
      onKeyDown={event => {
        if (event.key === "ArrowDown") { event.preventDefault(); openPopup(1); }
        else if (event.key === "ArrowUp") { event.preventDefault(); openPopup(-1); }
        else if (event.key === "Escape" && open) { event.preventDefault(); closePopup(false); }
      }}
    >
      <span>{selectedOption?.label || placeholder}</span><i aria-hidden="true">⌄</i>
    </button>
    {open && <div className="nd-select-popup-panel" onKeyDown={handlePopupKeyDown}>
      <label className="nd-select-popup-search">
        <span aria-hidden="true">⌕</span>
        <input
          ref={searchRef}
          type="search"
          value={query}
          placeholder={searchPlaceholder}
          aria-label={`Search ${ariaLabel.toLowerCase()}`}
          aria-controls={listId}
          aria-activedescendant={safeActiveIndex >= 0 ? `${id}-option-${safeActiveIndex}` : undefined}
          onChange={event => { setQuery(event.target.value); setActiveIndex(0); }}
        />
      </label>
      <div id={listId} className="nd-select-popup-options" role="listbox" aria-label={ariaLabel} ref={listRef} tabIndex={-1}>
        {visibleOptions.map((option, index) => <button
          type="button"
          role="option"
          tabIndex={-1}
          id={`${id}-option-${index}`}
          data-option-index={index}
          aria-selected={option.value === selectedValue}
          className={`nd-select-popup-option${index === safeActiveIndex ? " is-active" : ""}${option.value === selectedValue ? " is-selected" : ""}`}
          key={option.key}
          onMouseDown={event => event.preventDefault()}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => selectOption(option)}
        >{option.label}</button>)}
        {!visibleOptions.length && <p className="nd-select-popup-empty">No options match that search.</p>}
      </div>
    </div>}
  </div>;
}
