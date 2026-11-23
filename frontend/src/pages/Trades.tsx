import Records from "../components/tables/Records";
export default function Trades() {
  return (
    <>
      <h1>Trades</h1>
      <h2>Trade history</h2>
      <Records resource="trades" />
    </>
  );
}
