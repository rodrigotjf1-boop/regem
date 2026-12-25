'use client';

import { useRef, useState } from 'react';
import { Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { texto2 } from '@/components/ui/lista';
import { aoDigitar, aoGuardar, emFrase, foraDaFaixa, lerGrau, noCampo, type AlvoDeMedir } from '@/lib/cozinha';
import { toast } from '@/lib/toast';
import { CampoDoVisor } from './campo-do-visor';
import { FotoLida, useFotoDoVisor } from './foto-lida';
import { useAberto, useAnotar, useGrau, useHora } from './ganchos';
import { deNovoAs } from './hora';
import { Quadro, type OndeSeMede } from './pecas';

// ANOTAR A MEDIDA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, o diálogo "Anotar: geladeira dos molhos"): o mesmo quadro na aba
// Cozinha, na gaveta do equipamento, em Tarefas e na comida que está esfriando. Fora da faixa, a medida entra assim mesmo: o que muda é que
// o Regem pede outra. Sem conexão, ela fica guardada neste aparelho com a hora de agora e sobe sozinha.

export interface OQueFoiAnotado {
  alvo: AlvoDeMedir;
  guardada: boolean;
  /** Só do equipamento: a tela abre a gaveta dele, com o que conferir. */
  fora: boolean;
}

export function DialogoMedir({ alvo, onde, aoFechar, aoAnotar, aoMudar }: { alvo: AlvoDeMedir; onde: OndeSeMede; aoFechar: () => void; aoAnotar: (r: OQueFoiAnotado) => void; aoMudar: () => void }) {
  const hora = useHora(onde.loja.fuso);
  const campo = useGrau(alvo.tipo);
  const escritoAgora = useRef('');
  escritoAgora.current = campo.texto;
  // A foto só preenche o campo que está em branco: o número que a pessoa já escreveu é dela.
  const f = useFotoDoVisor((lido) => {
    if (!escritoAgora.current.trim()) campo.setTexto(noCampo(lido));
  });
  const envio = useAnotar(campo);
  const [erro, setErro] = useState('');
  const aberto = useAberto();

  const lendo = !!f.foto?.lendo;
  const aviso = campo.valor !== null && alvo.tipo && alvo.limite ? aoDigitar({ tipo: alvo.tipo, limite: alvo.limite }, campo.valor, deNovoAs(onde.deNovoMinutos, onde.loja.fuso)) : null;

  async function anotar() {
    const { valor } = campo;
    if (valor === null) return;
    setErro('');
    const r = await envio.anotar({
      alvo: alvo.alvo,
      alvoId: alvo.id,
      lido: f.foto?.leitura?.lido ?? null,
      fotoRef: f.foto?.leitura?.fotoRef ?? null,
      porta: 'tela',
      loja: onde.loja,
      quem: onde.eu,
      nome: alvo.nome,
    });
    if (!r) return;
    if ('motivo' in r) {
      if (r.releia) aoMudar();
      if (aberto.current && !r.releia) return setErro(r.motivo);
      toast.error(r.motivo, 9000);
      if (aberto.current) aoFechar();
      return;
    }
    const fora = r.guardada ? !!alvo.tipo && !!alvo.limite && foraDaFaixa(alvo.tipo, alvo.limite, valor) : r.resposta.fora;
    if (r.guardada) toast.info(aoGuardar(fora ? deNovoAs(onde.deNovoMinutos, onde.loja.fuso) : null), 9000);
    else toast.success(r.resposta.texto, 7000);
    aoMudar();
    // Quem fechou o quadro antes da resposta já está noutra coisa: nada se abre na frente dele.
    if (!aberto.current) return;
    aoFechar();
    aoAnotar({ alvo, guardada: r.guardada, fora: alvo.alvo === 'aparelho' && fora });
  }

  return (
    <Quadro titulo={`Anotar: ${emFrase(alvo.nome)}`} botao="Anotar" pronto={campo.valor !== null && !lendo} enviando={envio.enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void anotar()}>
      <Pares>
        {alvo.linhas.map((l) => (
          <Par key={l.nome} rotulo={l.nome}>
            {l.valor}
          </Par>
        ))}
        <Par rotulo="Quem mede">{onde.eu.nome ?? 'Você'}</Par>
        <Par rotulo="Hora">
          <span className="font-mono">{hora}</span>
        </Par>
      </Pares>
      <CampoDoVisor campo={campo} rotulo={alvo.pergunta} exemplo={alvo.exemplo}>
        {aviso && (
          <Faixa tom={aviso.tom} titulo={aviso.titulo}>
            {aviso.texto}
          </Faixa>
        )}
      </CampoDoVisor>
      {alvo.alvo === 'aparelho' && <FotoLida f={f} escrito={lerGrau(campo.texto)} dica="A foto é opcional. Eu leio o número, e você confirma." aoUsar={campo.setTexto} />}
      {alvo.dica && <p className={`break-words ${texto2}`}>{alvo.dica}</p>}
    </Quadro>
  );
}
