// A UNIDADE DE DISCO DA INSTALAÇÃO (EDGE-R1-09 da auditoria do edge, 28/11/2026). A batida do servidor da loja media sempre o
// disco C (`Get-PSDrive C`), mesmo com o Regem instalado noutro volume: o console via 9.000 MB livres no C enquanto o D, onde
// moram o banco e os backups, tinha 300 MB. A medida passa a ser a da unidade da pasta da instalação (o serviço roda com a
// pasta do backend como diretório atual) — e a unidade vai junto, para o console dizer qual mediu.

/** A letra (maiúscula) da unidade de um caminho do Windows ("D:\regem-edge\backend" → "D"); fora disso, "C". */
export function unidadeDaInstalacao(caminho) {
  const m = /^([a-zA-Z]):[\\/]/.exec(String(caminho ?? ''));
  return m ? m[1].toUpperCase() : 'C';
}
