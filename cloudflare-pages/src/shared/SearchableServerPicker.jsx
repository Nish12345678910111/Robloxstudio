import { useEffect, useMemo, useRef, useState } from "react";
import { filterPingServers } from "./autoPingerServerPicker.js";
import "./auto-pinger-server-picker.css";

export default function SearchableServerPicker({
  id,
  label = "Ping server",
  servers = [],
  value = "",
  onChange = () => {},
  disabled = false,
  emptyText = "No ping server configured",
  placeholder = "Select a ping server",
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const pickerRef = useRef(null);
  const triggerRef = useRef(null);
  const searchRef = useRef(null);
  const options = useMemo(() => filterPingServers(servers, query), [servers, query]);
  const selected = servers.find(server => server.id === value);
  const displayValue = selected?.label || (servers.length ? placeholder : emptyText);
  const optionsId = `${id}-options`;
  const activeOptionId = activeIndex >= 0 && activeIndex < options.length ? `${id}-option-${activeIndex}` : undefined;

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsidePointer = event => {
      if (pickerRef.current?.contains(event.target)) return;
      setOpen(false);
      setQuery("");
      setActiveIndex(-1);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [open]);

  function openPicker() {
    if (disabled) return;
    setQuery("");
    setActiveIndex(-1);
    setOpen(true);
  }

  function closePicker(restoreFocus = false) {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
    if (restoreFocus) triggerRef.current?.focus();
  }

  function selectServer(server) {
    onChange(server.id);
    closePicker(true);
  }

  function handleTriggerKeyDown(event) {
    if (!["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    if (open) searchRef.current?.focus();
    else openPicker();
  }

  function handleSearchKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      closePicker(true);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!options.length) return;
      setActiveIndex(current => {
        if (current < 0) return event.key === "ArrowDown" ? 0 : options.length - 1;
        return event.key === "ArrowDown"
          ? (current + 1) % options.length
          : (current <= 0 ? options.length - 1 : current - 1);
      });
      return;
    }
    if (event.key === "Home" && options.length) {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === "End" && options.length) {
      event.preventDefault();
      setActiveIndex(options.length - 1);
      return;
    }
    if (event.key === "Enter") {
      const choice = options[activeIndex] || (options.length === 1 ? options[0] : null);
      if (!choice) return;
      event.preventDefault();
      selectServer(choice);
    }
  }

  return <div className="auto-pinger-server-field">
    <span className="auto-pinger-server-label" id={`${id}-label`}>{label}</span>
    <div className={`auto-pinger-server-picker${open ? " is-open" : ""}`} ref={pickerRef} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) closePicker();
    }}>
      <button
        className="auto-pinger-server-trigger"
        id={id}
        type="button"
        ref={triggerRef}
        disabled={disabled}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={optionsId}
        onClick={() => open ? closePicker() : openPicker()}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="auto-pinger-server-value" id={`${id}-value`}>{displayValue}</span>
        <span className="auto-pinger-server-caret" aria-hidden="true">⌄</span>
      </button>

      {open && <div className="auto-pinger-server-menu">
        <label className="auto-pinger-server-search" htmlFor={`${id}-search`}>
          <span aria-hidden="true">⌕</span>
          <input
            id={`${id}-search`}
            ref={searchRef}
            type="search"
            role="combobox"
            aria-label={`Search ${label.toLowerCase()} options`}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded="true"
            aria-controls={optionsId}
            aria-activedescendant={activeOptionId}
            autoComplete="off"
            value={query}
            placeholder="Search by region or server name"
            onChange={event => { setQuery(event.target.value); setActiveIndex(-1); }}
            onKeyDown={handleSearchKeyDown}
          />
        </label>
        <div className="auto-pinger-server-options" id={optionsId} role="listbox" aria-label="Available ping servers">
          {options.map((server, index) => <button
            className={`auto-pinger-server-option${activeIndex === index ? " is-active" : ""}${server.id === value ? " is-selected" : ""}`}
            id={`${id}-option-${index}`}
            key={server.id}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={server.id === value}
            onMouseEnter={() => setActiveIndex(index)}
            onClick={() => selectServer(server)}
          >
            <span className="auto-pinger-server-option-mark" aria-hidden="true">◎</span>
            <span className="auto-pinger-server-option-copy"><b>{server.label}</b><small>{server.id}</small></span>
            <span className="auto-pinger-server-option-check" aria-hidden="true">{server.id === value ? "✓" : "↗"}</span>
          </button>)}
        </div>
        {options.length
          ? <p className="auto-pinger-server-menu-hint" role="status">{options.length} server{options.length === 1 ? "" : "s"} · Use ↑ ↓ and Enter to select</p>
          : <p className="auto-pinger-server-menu-empty" role="status">No matching servers. Try a region name or ID.</p>}
      </div>}
    </div>
  </div>;
}
