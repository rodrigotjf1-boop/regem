'use client';

import { useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import {
  corpoDaGuia,
  faltaNaGuia,
  formularioDaLeitura,
  GUIA_EM_BRANCO,
  type ComGuia,
  type FormularioDaGuia,
  type GuiaLida,
  type GuiaMandada,
} from '@/lib/agenda-obrigacoes';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Faixa } from '../contas/pecas';
import { CampoDeArquivo, useArquivo } from './arquivo';
import { CamposDaGuia } from './campos-da-guia';
import { erroAoConferir, OErroDaGuia, useResultadoDaGuia, type ErroDaGuia } from './resultado-da-guia';

// "ENVIAR A GUIA" (protótipo `mockups/regem-agenda-obrigacoes.html`, "A guia e o pagamento"): a foto ou o PDF, os campos que o Regem leu para
// a pessoa conferir, e a guia contra a agenda, linha por linha. Só depois disso aparece "Lançar com o PIN". A de outro mês, de outra
// empresa ou repetida fica segurada, com o motivo e sem o botão. A leitura não grava nada: o arquivo sai deste aparelho para ficar só
// quando a pessoa confere os campos. O exame ou o papel que não é guia nunca fica.

type Passo = 'foto' | 'lendo' | 'parou' | 'campos' | 'resultado';

export function GavetaDaGuia({ comGuia, inicial, hoje, aoFechar, aoMudar, aoAbrir, aoAjustes }: {
  /** As obrigações que esperam uma guia, com qualquer filtro na lista. */
  comGuia: readonly ComGuia[];
  /** A obrigação de onde a pessoa veio. */
  inicial?: ComGuia;
  hoje: string;
  aoFechar: () => void;
  /** A agenda mudou: a lista precisa ser lida de novo. */
  aoMudar: () => void;
  aoAbrir: (id: string) => void;
  aoAjustes: () => void;
}) {
  const [passo, setPasso] = useState<Passo>('foto');
  const [lida, setLida] = useState<GuiaLida | null>(null);
  const [f, setF] = useState<FormularioDaGuia>({ ...GUIA_EM_BRANCO, obrigacaoId: inicial?.id ?? '' });
  const [r, setR] = useState<GuiaMandada | null>(null);
  const [erro, setErro] = useState<ErroDaGuia | null>(null);
  const [enviando, setEnviando] = useState(false);
  const { arquivo, setArquivo, guardar } = useArquivo();
  /** Só a leitura mais nova vale (V64). Fechar a gaveta descarta a que estava em curso. */
  const vez = useRef(0);
  useEffect(
    () => () => {
      vez.current += 1;
    },
    [],
  );
  // O foco acompanha o passo: quem usa leitor de tela ouve onde está.
  const alto = useRef<HTMLHeadingElement>(null);
  const primeiro = useRef(true);
  useEffect(() => {
    if (primeiro.current) primeiro.current = false;
    else alto.current?.focus();
  }, [passo]);

  const campo = (mudou: Partial<FormularioDaGuia>) => {
    setErro(null);
    setF((a) => ({ ...a, ...mudou }));
  };
  const ler = async (escolhido: File) => {
    const minha = ++vez.current;
    setArquivo(escolhido);
    setErro(null);
    setLida(null);
    setPasso('lendo');
    try {
      const l = await apiAgenda.lerGuia(escolhido, f.obrigacaoId);
      if (minha !== vez.current) return;
      setLida(l);
      if (l.especie !== 'guia' && l.especie !== 'sem_leitura') {
        // O que não é guia sai daqui na hora, e não chega a ser guardado.
        setArquivo(null);
        setPasso('parou');
        return;
      }
      setF((a) => formularioDaLeitura(l, a));
      setPasso('campos');
    } catch (e) {
      if (minha !== vez.current) return;
      setArquivo(null);
      setErro({ texto: handleApiError(e, 'Não consegui ler o arquivo agora. Tente de novo, ou preencha os campos.') });
      setPasso('foto');
    }
  };
  const voltarAFoto = () => {
    vez.current += 1;
    setArquivo(null);
    setLida(null);
    setErro(null);
    setPasso('foto');
  };
  const irAosCampos = () => {
    vez.current += 1;
    setErro(null);
    setPasso('campos');
  };

  const falta = faltaNaGuia(f);
  const conferir = async (obrigacaoId = f.obrigacaoId) => {
    if (enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      const mandada = await apiAgenda.registrarGuia(corpoDaGuia({ ...f, obrigacaoId }, await guardar()));
      setF((a) => ({ ...a, obrigacaoId }));
      setR(mandada);
      setPasso('resultado');
      aoMudar();
    } catch (e) {
      setErro(erroAoConferir(e));
    } finally {
      setEnviando(false);
    }
  };
  const resultado = useResultadoDaGuia({ r, obrigacaoId: f.obrigacaoId, alto, enviando, aoFechar, aoMudar, aoAbrir, aoAjustes, aoConferirLa: (outra) => void conferir(outra) });

  const opcoes = [...(inicial && !comGuia.some((c) => c.id === inicial.id) ? [inicial] : []), ...comGuia];
  if (lida?.obrigacao && !opcoes.some((c) => c.id === lida.obrigacao?.id)) opcoes.push(lida.obrigacao);

  let corpo: React.ReactNode;
  let pe: React.ReactNode = (
    <Button type="button" variant="outline" onClick={aoFechar}>
      Fechar
    </Button>
  );
  if (passo === 'foto') {
    corpo = (
      <>
        <h3 ref={alto} tabIndex={-1} className="font-display text-base font-bold outline-none">
          A guia que o contador mandou
        </h3>
        <p>Tire a foto da guia inteira, de frente e com luz, ou escolha o PDF. O Regem lê e confere com a agenda. Lançar, só com o seu PIN.</p>
        <CampoDeArquivo rotulo="A guia, em foto ou PDF" arquivo={null} aoMudar={(novo) => novo && void ler(novo)} grande />
        <Button type="button" variant="ghost" className={BOTAO_DO_PE} onClick={irAosCampos}>
          Não tenho o arquivo: preencher à mão
        </Button>
      </>
    );
  } else if (passo === 'lendo') {
    corpo = (
      <div aria-busy="true" className="space-y-4">
        <h3 ref={alto} tabIndex={-1} role="status" className="font-display text-base font-bold outline-none">
          Lendo a guia…
        </h3>
        <p className="[overflow-wrap:anywhere]">{arquivo?.name}. Leva alguns segundos. Nada é gravado agora.</p>
        <SkeletonList rows={3} />
      </div>
    );
    pe = (
      <>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={voltarAFoto}>
          Escolher outro arquivo
        </Button>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={irAosCampos}>
          Preencher à mão
        </Button>
      </>
    );
  } else if (passo === 'parou' && lida) {
    corpo = (
      <>
        <h3 ref={alto} tabIndex={-1} className="sr-only">
          {lida.titulo}
        </h3>
        <Faixa tom="aviso" titulo={lida.titulo}>
          {lida.texto}
        </Faixa>
      </>
    );
    pe = (
      <>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={irAosCampos}>
          Preencher à mão
        </Button>
        <Button type="button" className={BOTAO_DO_PE} onClick={voltarAFoto}>
          Escolher outro arquivo
        </Button>
      </>
    );
  } else if (passo === 'campos') {
    corpo = (
      <>
        <h3 ref={alto} tabIndex={-1} className="font-display text-base font-bold outline-none">
          {lida?.especie === 'guia' ? 'O que o Regem leu' : 'Os campos da guia'}
        </h3>
        {lida && (
          <Faixa tom={lida.especie === 'guia' ? 'info' : 'aviso'} titulo={lida.titulo}>
            {lida.texto}
          </Faixa>
        )}
        {(lida?.avisos ?? []).map((a) => (
          <Faixa key={a} tom="aviso">
            {a}
          </Faixa>
        ))}
        {arquivo && (
          <p className={`[overflow-wrap:anywhere] text-xs ${texto2}`}>
            O arquivo {arquivo.name} vai junto com a guia.{' '}
            <button type="button" className="font-semibold underline underline-offset-4" onClick={() => setArquivo(null)}>
              Tirar
            </button>
          </p>
        )}
        <CamposDaGuia f={f} opcoes={opcoes} hoje={hoje} aoMudar={campo} />
      </>
    );
    pe = (
      <>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={voltarAFoto}>
          Escolher outro arquivo
        </Button>
        <Button type="button" className={BOTAO_DO_PE} disabled={!!falta || enviando} onClick={() => void conferir()}>
          {enviando ? 'Conferindo…' : 'Conferir com a agenda'}
        </Button>
      </>
    );
  } else if (passo === 'resultado') {
    ({ corpo, pe } = resultado);
  }

  return (
    <>
      <Gaveta titulo="Enviar a guia" aoFechar={aoFechar} voltarPara="agenda-titulo" media rodape={pe}>
        <div className="space-y-4 text-sm" data-passo={passo}>
          {corpo}
          {erro && <OErroDaGuia erro={erro} aoAbrir={aoAbrir} />}
        </div>
      </Gaveta>
      {resultado.dialogo}
    </>
  );
}
