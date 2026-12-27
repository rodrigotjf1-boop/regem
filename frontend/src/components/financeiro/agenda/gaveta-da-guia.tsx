'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import {
  corpoDaGuia,
  faltaNaGuia,
  formularioDaLeitura,
  GUIA_EM_BRANCO,
  limparLinha,
  limparPix,
  mesesDaGuia,
  soPorPix,
  type ComGuia,
  type FormularioDaGuia,
  type GuiaLida,
  type GuiaMandada,
} from '@/lib/agenda-obrigacoes';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa } from '../contas/pecas';
import { AGuia } from './a-guia';
import { CampoDeArquivo, useArquivo } from './arquivo';
import { DialogoDaAgenda, type DialogoAberto } from './dialogos';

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
  const id = useId();
  const [passo, setPasso] = useState<Passo>('foto');
  const [lida, setLida] = useState<GuiaLida | null>(null);
  const [f, setF] = useState<FormularioDaGuia>({ ...GUIA_EM_BRANCO, obrigacaoId: inicial?.id ?? '' });
  const [r, setR] = useState<GuiaMandada | null>(null);
  const [erro, setErro] = useState<{ texto: string; outra?: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [dialogo, setDialogo] = useState<DialogoAberto | null>(null);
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
      const outra = e instanceof ApiError && e.code === 'GUIA_DE_OUTRA' ? (e.details as { obrigacaoId?: unknown } | undefined)?.obrigacaoId : undefined;
      setErro({ texto: handleApiError(e, 'Não consegui conferir a guia agora. Nada foi lançado. Tente de novo.'), ...(typeof outra === 'string' ? { outra } : {}) });
    } finally {
      setEnviando(false);
    }
  };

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
        <div className="space-y-1">
          <Label htmlFor={`${id}-qual`}>De qual obrigação é</Label>
          <Select id={`${id}-qual`} value={f.obrigacaoId} onChange={(e) => campo({ obrigacaoId: e.target.value })}>
            <option value="">Escolha</option>
            {opcoes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} ({c.escopo})
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-mes`}>O mês que a guia diz</Label>
            <Select id={`${id}-mes`} value={f.mes} onChange={(e) => campo({ mes: e.target.value })}>
              <option value="">Não está na guia</option>
              {mesesDaGuia(hoje, f.mes).map((m) => (
                <option key={m.v} value={m.v}>
                  {m.rotulo}
                </option>
              ))}
            </Select>
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-vence`}>Vence em</Label>
            <Input id={`${id}-vence`} type="date" value={f.vencimento} onChange={(e) => campo({ vencimento: e.target.value })} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-valor`}>Valor</Label>
            <InputMoeda id={`${id}-valor`} value={f.valor} onChange={(valor) => campo({ valor })} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-cnpj`}>CNPJ da empresa na guia</Label>
            <Input id={`${id}-cnpj`} value={f.documento} maxLength={20} autoComplete="off" onChange={(e) => campo({ documento: e.target.value })} />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-quem`}>Quem recebe</Label>
          <Input id={`${id}-quem`} value={f.quemRecebe} maxLength={80} autoComplete="off" onChange={(e) => campo({ quemRecebe: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-linha`}>Código de barras</Label>
          <textarea
            id={`${id}-linha`}
            value={f.linha}
            rows={2}
            inputMode="numeric"
            autoComplete="off"
            onChange={(e) => campo({ linha: limparLinha(e.target.value) })}
            className={`${AREA_DE_TEXTO} font-mono`}
            aria-describedby={`${id}-linha-dica`}
          />
          <p id={`${id}-linha-dica`} className={`text-xs ${texto2}`}>
            Os números de cima das barras. O FGTS não tem: ele só se paga por Pix.
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-pix`}>Pix copia e cola</Label>
          <textarea id={`${id}-pix`} value={f.pix} rows={3} autoComplete="off" onChange={(e) => campo({ pix: limparPix(e.target.value) })} className={`${AREA_DE_TEXTO} break-all font-mono`} />
        </div>
        {falta && <p className={`text-xs ${texto2}`}>{falta}</p>}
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
  } else if (passo === 'resultado' && r) {
    const { guia: g, pertenceA, obrigacao: o } = r;
    const lanca = g.acoes.some((a) => a === 'lancar' || a === 'lancar_com_o_contador');
    corpo = (
      <>
        <h3 ref={alto} tabIndex={-1} className="break-words font-display text-base font-bold outline-none">
          {o ? `${o.nome} (${o.escopo})` : 'A guia contra a agenda'}
        </h3>
        {r.jaEstava && <p className={texto2}>Esta guia já tinha sido mandada. É a mesma, uma vez só.</p>}
        <AGuia g={g} soPix={soPorPix(o?.id ?? f.obrigacaoId)} />
        {!r.guardada && <p className={texto2}>Ela não ficou guardada, porque não é desta obrigação.</p>}
        {lanca && <p className={texto2}>Lançar põe a guia em Contas a pagar, com os avisos. Não paga.</p>}
      </>
    );
    pe = (
      <>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={aoFechar}>
          {lanca ? 'Agora não' : 'Fechar'}
        </Button>
        {g.acoes.includes('descartar') && o && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setDialogo({ qual: 'descartar', guia: g })}>
            Descartar
          </Button>
        )}
        {o && g.confere !== 'confere' && o.acoes.includes('perguntar') && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setDialogo({ qual: 'perguntar' })}>
            Perguntar ao contador
          </Button>
        )}
        {pertenceA && (
          <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => void conferir(pertenceA.id)}>
            {enviando ? 'Conferindo…' : `É de ${pertenceA.nome}: conferir lá`}
          </Button>
        )}
        {lanca && o && (
          <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setDialogo({ qual: 'lancar', guia: g })}>
            {g.acoes.includes('lancar') ? 'Lançar com o PIN' : 'O contador confirmou: lançar'}
          </Button>
        )}
        {!lanca && !pertenceA && o && g.contaId && (
          <Button type="button" className={BOTAO_DO_PE} onClick={() => aoAbrir(o.id)}>
            Abrir a obrigação
          </Button>
        )}
      </>
    );
  }

  return (
    <>
      <Gaveta titulo="Enviar a guia" aoFechar={aoFechar} voltarPara="agenda-titulo" media rodape={pe}>
        <div className="space-y-4 text-sm" data-passo={passo}>
          {corpo}
          {erro && (
            <div role="alert" className="space-y-2 rounded-md bg-destructive/10 px-3 py-2">
              <p className="break-words">{erro.texto}</p>
              {erro.outra && (
                <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => aoAbrir(erro.outra as string)}>
                  Abrir onde ela está
                </Button>
              )}
            </div>
          )}
        </div>
      </Gaveta>
      {dialogo && r?.obrigacao && (
        <DialogoDaAgenda
          aberto={dialogo}
          o={r.obrigacao}
          aoFechar={() => setDialogo(null)}
          aoMudar={() => {
            aoMudar();
            aoAbrir((r.obrigacao as { id: string }).id);
          }}
          aoAjustes={aoAjustes}
        />
      )}
    </>
  );
}
