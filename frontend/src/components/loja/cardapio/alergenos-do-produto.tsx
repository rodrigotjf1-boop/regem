'use client';

import { comMaiuscula, listaParaLer } from '@/lib/alergenos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BLOCO DOS AVISOS na página do produto do cardápio online (protótipos `regem-atendente-alergenos-agendado.html`, D2, e
// `regem-seguranca-dos-alimentos.html`, SA-8 e SA-9; mig 454 e 628). O texto vem pronto do servidor (`avisos.texto`), o mesmo do
// cardápio de papel e da página dos assistentes: aqui ele só é escrito. A loja que nunca marcou nada não recebe `avisos`, e nada
// aparece. A ordem: o texto; a dúvida do rótulo que trocou; o glúten e a lactose que a loja confirmou que NÃO tem; a nota dos
// adicionais (A7); a frase de cautela da loja (A9); e, no prato cru ou mal passado, a frase do asterisco.
export function AlergenosDoProduto({ a, avisos, frase, asterisco }: { a: any; avisos?: any; frase?: string | null; asterisco?: string | null }) {
  const texto = typeof avisos?.texto === 'string' ? avisos.texto : '';
  if (!texto) return <SoAlergenos a={a} frase={frase} />;
  const naoTem = [a?.gluten === 'nao' ? 'não contém glúten' : '', a?.lactose === 'nao' ? 'não contém lactose' : ''].filter(Boolean).join(' · ');
  return (
    <section className="p-alerg" aria-label="Alérgenos e avisos">
      <h3>Alérgenos e avisos</h3>
      <p>{texto}</p>
      {avisos.aConferir && <p>{avisos.aConferir}</p>}
      {naoTem && <p>{comMaiuscula(naoTem)}.</p>}
      <p className="p-alerg-n">Vale para o produto como vem. Adicionais podem mudar.</p>
      {frase && <p className="p-alerg-n">{frase}</p>}
      {avisos.cru === true && asterisco && <p className="p-alerg-n">* {asterisco}</p>}
    </section>
  );
}

/** O servidor ainda na versão anterior, enquanto a nova sobe: manda só os alérgenos do produto informado, sem o texto pronto. */
function SoAlergenos({ a, frase }: { a: any; frase?: string | null }) {
  if (!a || typeof a !== 'object') return null;
  const contem: string[] = Array.isArray(a.contem) ? a.contem : [];
  const podeConter: string[] = Array.isArray(a.podeConter) ? a.podeConter : [];
  const gl = a.gluten === 'sim' ? 'Contém glúten' : a.gluten === 'nao' ? 'Não contém glúten' : null;
  const la = a.lactose === 'sim' ? 'contém lactose' : a.lactose === 'nao' ? 'não contém lactose' : null;
  const glLa = [gl, la].filter(Boolean).join(' · ');
  return (
    <section className="p-alerg" aria-label="Alérgenos">
      <h3>Alérgenos</h3>
      {contem.length > 0 && <p><b>Contém:</b> {listaParaLer(contem)}.</p>}
      {podeConter.length > 0 && <p><b>Pode conter:</b> {listaParaLer(podeConter)}.</p>}
      {!contem.length && !podeConter.length && <p>Nenhum alérgeno da lista.</p>}
      {glLa && <p>{comMaiuscula(glLa)}.</p>}
      <p className="p-alerg-n">Vale para o produto como vem. Adicionais podem mudar.</p>
      {frase && <p className="p-alerg-n">{frase}</p>}
    </section>
  );
}
