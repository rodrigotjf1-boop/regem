'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { reaisDe } from '@/lib/compras-prontas';
import {
  camposDoPreco, comALeitura, cotacaoDaRecusa, OUTRA_EMBALAGEM, propostaDosCampos,
  type CamposDaProposta, type CotacaoNaTela, type ErrosDaProposta, type FornecedorNaCotacao, type Leitura,
} from '@/lib/cotacoes';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { Faixa, type TomDaFaixa } from '@/components/fiscal/conferencia/faixa';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { OQueEscreveu } from '../envio/envio';

// "ANOTAR O PREÇO": o que vale na comparação é o que uma pessoa conferiu, e não o que chegou escrito (CF-9). Quando ela pede, a IA da
// empresa separa a resposta nos campos, com as palavras dele embaixo de cada um; nada se guarda antes de "Guardar o preço".

const TEXTO_MAXIMO = 4_000;
type Recado = { tom: TomDaFaixa; titulo: string; texto?: string };

export function AnotarPreco({ c, f, voltarPara, aoFechar, aoMudar, aoFecharACotacao }: {
  c: CotacaoNaTela;
  /** O fornecedor como ele está agora: se alguém anotou enquanto isso, já é o de depois. */
  f: FornecedorNaCotacao;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: (c: CotacaoNaTela) => void;
  /** A cotação se fechou enquanto a pessoa escrevia: o motivo aparece nela. */
  aoFecharACotacao: (motivo: string, c: CotacaoNaTela) => void;
}) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const [campos, setCampos] = useState<CamposDaProposta>(() => camposDoPreco(c, f.preco));
  // A do preço que a pessoa viu: se outro for anotado enquanto ela escreve, a porta recusa, e só então vale a de agora.
  const [versao, setVersao] = useState(f.versao);
  const [texto, setTexto] = useState('');
  const [erros, setErros] = useState<ErrosDaProposta>({});
  const [disse, setDisse] = useState<Leitura['disse'] | null>(null);
  const [recado, setRecado] = useState<Recado | null>(null);
  const [fazendo, setFazendo] = useState<'' | 'ler' | 'guardar'>('');
  const irPara = useLevarOFoco();
  const outra = campos.unidade === OUTRA_EMBALAGEM;
  const mudar = (campo: keyof CamposDaProposta) => (v: string) => {
    setCampos((x) => ({ ...x, [campo]: v }));
    setErros((e) => ({ ...e, [campo]: undefined }));
  };
  const avisar = (r: Recado) => {
    setRecado(r);
    irPara(id('recado'));
  };

  async function lerResposta() {
    if (fazendo) return;
    setFazendo('ler');
    setRecado(null);
    try {
      const r = await apiCompras.lerResposta(c.id, f.rascunhoId, texto.trim());
      if (r.lida) {
        const { lida } = r;
        setCampos((x) => comALeitura(x, lida));
        setDisse(lida.disse);
        setErros({});
        avisar({ tom: 'info', titulo: 'Li a resposta. Confira cada campo antes de guardar.', texto: lida.outraMedida ? `Ele fala em ${lida.outraMedida}: escreva quanto vem dentro.` : undefined });
      } else avisar({ tom: 'aviso', titulo: r.motivo });
    } catch (e) {
      avisar({ tom: 'aviso', titulo: handleApiError(e, 'Não consegui ler a resposta agora.'), texto: 'Preencha os campos com o que ele escreveu.' });
    } finally {
      setFazendo('');
    }
  }

  async function guardar() {
    if (fazendo) return;
    const r = propostaDosCampos(campos, versao, texto, hojeNaLoja());
    if ('erros' in r) {
      setErros(r.erros);
      const [primeiro] = (['preco', 'outra', 'traz', 'chegaEm', 'pagaDias'] as const).filter((x) => r.erros[x]);
      if (primeiro) irPara(id(primeiro));
      return;
    }
    setErros({});
    setRecado(null);
    setFazendo('guardar');
    try {
      aoMudar(await apiCompras.anotarProposta(c.id, f.rascunhoId, r.proposta));
      toast.success(`Preço de ${f.fornecedor.nome} anotado.`);
      aoFechar();
    } catch (e) {
      setFazendo('');
      const titulo = handleApiError(e, 'Não consegui guardar o preço agora.');
      const nova = e instanceof ApiError ? cotacaoDaRecusa(e.details) : null;
      if (nova?.fechada) return aoFecharACotacao(titulo, nova);
      const dele = nova?.fornecedores.find((x) => x.rascunhoId === f.rascunhoId);
      const agora = dele?.preco;
      if (nova) aoMudar(nova);
      if (dele) setVersao(dele.versao);
      avisar({
        tom: nova ? 'aviso' : 'critico', titulo,
        texto: agora ? `Agora vale ${reaisDe(agora.precoCentavos)} ${agora.medida}, ${reaisDe(agora.totalCentavos)} com o frete. Para trocar pelo seu, guarde de novo.` : 'O que você escreveu continua aqui.',
      });
    }
  }

  const temOQueLer = f.escreveu.length > 0 || !!texto.trim();
  return (
    <Dialogo titulo={`O preço de ${f.fornecedor.nome}`} aoFechar={aoFechar} fecharNoFundo={false} voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>Voltar</Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => void guardar()}>{fazendo === 'guardar' ? 'Guardando…' : 'Guardar o preço'}</Button>
        </>
      }>
      <div className="space-y-4 text-sm" data-anotar={f.numero}>
        <p className="break-words"><b>{c.titulo}</b></p>
        {f.escreveu.length > 0 && <OQueEscreveu escritas={f.escreveu} />}
        <div className="space-y-1.5">
          <Label htmlFor={id('texto')}>{f.escreveu.length ? 'Ele disse mais alguma coisa? (opcional)' : 'O que ele respondeu (opcional)'}</Label>
          <textarea id={id('texto')} rows={2} maxLength={TEXTO_MAXIMO} className={AREA_DE_TEXTO} value={texto} onChange={(e) => setTexto(e.target.value)} />
          <Button type="button" variant="outline" className={`bg-card ${BOTAO_DO_PE}`} disabled={!!fazendo || !temOQueLer} onClick={() => void lerResposta()}>{fazendo === 'ler' ? 'Lendo…' : 'Ler a resposta'}</Button>
          <p className={`break-words text-xs ${texto2}`}>O Regem separa a resposta nos campos com a IA da empresa. Você confere e guarda.</p>
        </div>
        {recado && <Faixa id={id('recado')} tom={recado.tom} alerta titulo={recado.titulo} texto={recado.texto} />}
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          <Campo id={id('preco')} rotulo="Preço" erro={erros.preco} disse={disse?.preco}>
            {(descritoPor) => <InputMoeda id={id('preco')} value={campos.preco} descritoPor={descritoPor} onChange={mudar('preco')} />}
          </Campo>
          <Campo id={id('unidade')} rotulo="Preço por">
            {() => (
              <Select id={id('unidade')} value={campos.unidade} onChange={(e) => mudar('unidade')(e.target.value)}>
                {c.medidas.map((m) => <option key={m.unidade} value={m.unidade}>{m.rotulo.replace(/^[oa] /, '')}</option>)}
                <option value={OUTRA_EMBALAGEM}>outra embalagem</option>
              </Select>
            )}
          </Campo>
          {outra && (
            <>
              <Campo id={id('outra')} rotulo="Nome da embalagem" erro={erros.outra} dica="Peça, fardo, balde…">
                {(descritoPor) => <Input id={id('outra')} value={campos.outra} maxLength={60} autoComplete="off" aria-describedby={descritoPor} aria-invalid={erros.outra ? 'true' : undefined} onChange={(e) => mudar('outra')(e.target.value)} />}
              </Campo>
              <Campo id={id('traz')} rotulo={`Quanto vem dentro (${c.dentro})`} erro={erros.traz}>
                {(descritoPor) => <Input id={id('traz')} value={campos.traz} inputMode="decimal" maxLength={12} autoComplete="off" className="font-mono" aria-describedby={descritoPor} aria-invalid={erros.traz ? 'true' : undefined} onChange={(e) => mudar('traz')(e.target.value)} />}
              </Campo>
            </>
          )}
          <Campo id={id('frete')} rotulo="Frete" dica="Em branco, ele não disse. Sem frete, 0,00." disse={disse?.frete}>
            {(descritoPor) => <InputMoeda id={id('frete')} value={campos.frete} placeholder="Não disse" descritoPor={descritoPor} onChange={mudar('frete')} />}
          </Campo>
          <Campo id={id('chegaEm')} rotulo="Chega em" erro={erros.chegaEm} disse={disse?.entrega}>
            {(descritoPor) => <Input id={id('chegaEm')} type="date" value={campos.chegaEm} min={hojeNaLoja()} aria-describedby={descritoPor} aria-invalid={erros.chegaEm ? 'true' : undefined} onChange={(e) => mudar('chegaEm')(e.target.value)} />}
          </Campo>
          <Campo id={id('pagaDias')} rotulo="Prazo para pagar, em dias" erro={erros.pagaDias} dica="À vista, 0." disse={disse?.prazo}>
            {(descritoPor) => <Input id={id('pagaDias')} value={campos.pagaDias} inputMode="numeric" maxLength={3} autoComplete="off" className="font-mono" aria-describedby={descritoPor} aria-invalid={erros.pagaDias ? 'true' : undefined} onChange={(e) => mudar('pagaDias')(e.target.value)} />}
          </Campo>
        </div>
      </div>
    </Dialogo>
  );
}

/** Um campo com a dica, o que o fornecedor disse dele e o que falta, os três ligados ao campo. */
function Campo({ id, rotulo, dica, disse, erro, children }: {
  id: string;
  rotulo: string;
  dica?: string;
  disse?: string | null;
  erro?: string;
  children: (descritoPor: string | undefined) => React.ReactNode;
}) {
  const partes = [dica && `${id}-dica`, disse && `${id}-disse`, erro && `${id}-erro`].filter(Boolean);
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      {children(partes.length ? partes.join(' ') : undefined)}
      {dica && <span id={`${id}-dica`} className={`block break-words text-xs ${texto2}`}>{dica}</span>}
      {disse && <span id={`${id}-disse`} className={`block break-words text-xs ${texto2}`}>Ele disse: &quot;{disse}&quot;</span>}
      {erro && <span id={`${id}-erro`} role="alert" className="block break-words text-sm font-semibold text-destructive">{erro}</span>}
    </div>
  );
}
