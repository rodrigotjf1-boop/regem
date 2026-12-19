// A sigla com hífen (REP-C, REP-P) numa linha só: o navegador quebrava a linha depois do hífen ("REP-" / "C") — roteiro
// ponto-oficial, 540 px, a palavra partida que a medida pelo Range acha (ERR-1822).
export function Sigla({ children }: { children: React.ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
}
