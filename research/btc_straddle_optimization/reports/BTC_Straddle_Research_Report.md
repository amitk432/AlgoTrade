# BTC ATM Short Straddle Optimization — Final Research Report

**Generated:** 2026-12-01T14:27:34.704404+00:00  
**Historical Period:** 2020-02-04 to 2026-11-28 (2,488 calendar days)  
**Fixed Sizing:** $100 Capital | 100 Lots per leg (0.1 BTC) | Fixed Lot (No Compounding)  
**Total Unique Scenarios Evaluated:** 8,881 (7,546 Base-Case Cost + 1,335 Zero-Cost)  

## 1. Executive Summary & Baseline Comparison

- **Best Overall Balanced Strategy (`SCN-353B0001E696`):** Entry **21:00 IST**, Exit **16:00**, Days **Tue,Thu,Fri**, SL **50.0%**, TP **50.0%**, Breakeven **Enabled ($40.0 / +$1)**, Trailing SL **Enabled ($40.0 / -$0.5)**.
- **Performance (Base Costs 3 bps + 10 pts):** Net P&L **$5,170.39** (Gross $11,705.19), Max DD **$1,530.91**, Win Rate **71.85%**, Sharpe **2.435**, Profitable Months **69.51%**, OOS Net P&L **$-271.67**, Delta-Era Net P&L **$2,131.82**.
- **Current UI Baseline (`22:00 -> 17:30`, All 7 days, BE $12/$1, Trail $15/$4):** Gross **$13,016.68**, Net after Base Costs **$-1,780.47**, Max DD **$3,649.88**, Sharpe **-0.767**.

## 2. Recommended Strategy Profiles (Base Case Costs: 3 bps + 10 pts)

| Profile | Entry | Exit | Days | BE | Trail | Net P&L | Max DD | Sharpe | OOS Net | Delta Era Net |
|---|---|---|---|---|---|---:|---:|---:|---:|---:|
| A_Best_Overall_Balanced | 21:00 | 16:00 | Tue,Thu,Fri | $40.0 | $40.0/-$0.5 | $5,170.39 | $1,530.91 | 2.435 | $-271.67 | $2,131.82 |
| B_Maximum_Profit | 21:00 | 17:00 | Mon-Fri | $40.0 | $45.0/-$0.5 | $5,544.52 | $1,726.28 | 1.467 | $-171.95 | $2,747.63 |
| C_Capital_Preservation | 21:15 | 17:30 | Thu | $3.0 | $40.0/-$0.5 | $443.18 | $77.25 | 2.739 | $35.62 | $103.62 |
| D_Consistent_Income | 21:15 | 17:30 | Thu | $3.0 | $40.0/-$0.5 | $443.18 | $77.25 | 2.739 | $35.62 | $103.62 |
| E_Best_Risk_Adjusted | 21:00 | 16:00 | Thu | $40.0 | $15.0/-$4.0 | $602.40 | $601.97 | 1.615 | $-544.58 | $-269.08 |
| F_Best_Overnight | 21:00 | 16:00 | Tue,Thu,Fri | $40.0 | $40.0/-$0.5 | $5,170.39 | $1,530.91 | 2.435 | $-271.67 | $2,131.82 |
| G_Best_Intraday | 00:00 | 17:00 | Thu,Sat,Sun | Off | Off | $2,514.03 | $1,009.37 | 1.493 | $-284.07 | $479.35 |
| H_Best_Expiry | 21:00 | 17:30 | Thu | $12.0 | $15.0/-$4.0 | $407.43 | $468.22 | 1.239 | $-432.15 | $-243.37 |
| I_Best_Weekend | 21:00 | 13:00 | Sat-Sun | $3.0 | $15.0/-$4.0 | $317.73 | $338.54 | 1.101 | $-151.58 | $-139.03 |
| J_Best_Weekday | 21:00 | 11:00 | Mon-Fri | $40.0 | $40.0/-$0.5 | $5,279.16 | $1,844.65 | 1.496 | $-280.03 | $2,548.79 |
| Baseline_UI_Current | 22:00 | 17:30 | All 7 Days | $12.0 | $15.0/-$4.0 | $-1,780.47 | $3,649.88 | -0.767 | $-2,099.34 | $-3,128.29 |