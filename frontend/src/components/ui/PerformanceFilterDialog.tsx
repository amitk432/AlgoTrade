import { DateField } from "./Calendar";
import { FilterDialog } from "./FilterDialog";
import { allPerformance, filterSummary, periods, rangeError, rangeFor, type PerformanceFilters } from "../../utils/performanceFilters";

export function PerformanceFilterDialog({ value, apply, today }: {
  value: PerformanceFilters;
  apply: (next: PerformanceFilters) => void;
  today: string;
}) {
  return <FilterDialog title="Performance filters" value={value} defaults={allPerformance} apply={apply}
    summary={filterSummary(value)} validate={draft => rangeError(draft, today)}>
    {(draft, change) => {
      const dates = rangeFor(draft, today);
      return <div className="perf-filter-body">
        <fieldset>
          <legend>Quick dates</legend>
          <div className="perf-choices">
            {periods.map(([key, label]) => <label key={key}>
              <input type="radio" name="period" checked={draft.period === key}
                onChange={() => change({ ...draft, period: key, start: "", end: "" })} />
              <span>{label}</span>
            </label>)}
          </div>
        </fieldset>
        <div className="perf-dates">
          {(["start", "end"] as const).map(field => <div key={field}>
            <span>{field === "start" ? "Start date" : "End date"}</span>
            <DateField ariaLabel={field === "start" ? "Start date" : "End date"} value={dates[field]} max={today}
              onChange={next=>change({ ...draft, ...dates, period:"custom", [field]:next })}/>
          </div>)}
        </div>
        <small>Both dates are included. Times use IST.</small>
        <fieldset>
          <legend>Execution mode</legend>
          <div className="perf-choices">
            {(["all", "paper", "live"] as const).map(mode => <label key={mode}>
              <input type="radio" name="filter-mode" checked={draft.mode === mode} onChange={() => change({ ...draft, mode })} />
              <span>{{all: "All modes", paper: "Paper", live: "Live"}[mode]}</span>
            </label>)}
          </div>
        </fieldset>
        <fieldset>
          <legend>Cycle outcome</legend>
          <div className="perf-choices">
            {(["all", "wins", "losses"] as const).map(outcome => <label key={outcome}>
              <input type="radio" name="filter-outcome" checked={draft.outcome === outcome} onChange={() => change({ ...draft, outcome })} />
              <span>{{all: "All cycles", wins: "Wins", losses: "Losses"}[outcome]}</span>
            </label>)}
          </div>
        </fieldset>
      </div>;
    }}
  </FilterDialog>;
}
