import { Navigate } from "react-router-dom";

export default function GoldPage() {
  return <Navigate to="/backtesting?asset=gold-options" replace />;
}
