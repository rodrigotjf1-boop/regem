'use client';

import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Selo, texto2 } from '@/components/ui/lista';
import type { ParteDoCampo, PerguntaDoPapel } from '@/lib/api-leitor';
import { emBranco, partesParaPreencher, textosDasPartes, type ItemDaFicha } from '@/lib/ficha-do-papel';
import type { VerNoPapel } from './o-papel';

// LEITOR DE DOCUMENTOS — um campo de "O que eu li": o valor, de que página saiu, "Lido 2 vezes, igual", "Ver no papel" e "Mudar"; ou a
// pergunta do que não deu para ler, já aberta, com as duas leituras para escolher quando elas não batem.

const NAO_LI: Record<PerguntaDoPapel['motivo'], string> = {
  nao_deu: 'Não deu para ler',
  nao_achei: 'Não está no papel',
  trecho_nao_achado: 'Não achei no papel',
  duas_leituras: 'As leituras não batem',
  sem_segunda_leitura: 'Lido uma vez só',
};

const LINK = 'min-h-11 rounded-sm text-sm font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground';

function Caixa({ id, parte, valor, ruim, descrita, aoMudar }: { id: string; parte: ParteDoCampo; valor: string; ruim: boolean; descrita?: string; aoMudar: (v: string) => void }) {
  const comum = { id, value: valor, 'aria-invalid': ruim || undefined, 'aria-describedby': descrita };
  if (parte.tipo === 'sim' || parte.tipo === 'opcao') {
    const opcoes = parte.tipo === 'sim' ? [{ valor: 'sim', nome: 'Sim' }, { valor: 'nao', nome: 'Não' }] : (parte.opcoes ?? []);
    return (
      <Select {...comum} onChange={(e) => aoMudar(e.target.value)}>
        <option value="">Em branco</option>
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.nome}
          </option>
        ))}
      </Select>
    );
  }
  if (parte.tipo === 'dia' || parte.tipo === 'mes') return <Input {...comum} type={parte.tipo === 'dia' ? 'date' : 'month'} onChange={(e) => aoMudar(e.target.value)} />;
  if (parte.tipo === 'texto' && (parte.max ?? 0) > 120)
    return (
      <textarea
        {...comum}
        rows={3}
        maxLength={parte.max ?? undefined}
        onChange={(e) => aoMudar(e.target.value)}
        className="w-full rounded-md border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    );
  return (
    <Input
      {...comum}
      inputMode={parte.tipo === 'texto' ? undefined : parte.tipo === 'inteiro' ? 'numeric' : 'decimal'}
      maxLength={parte.tipo === 'texto' ? (parte.max ?? 200) : 20}
      placeholder={parte.tipo === 'valor' ? '0,00' : undefined}
      autoComplete="off"
      onChange={(e) => aoMudar(e.target.value)}
    />
  );
}

export function CampoDaFicha({
  item,
  aberto,
  contando,
  recusa,
  ver,
  marcado,
  aoTirarDeNovo,
  aoMudar,
  aoEscolher,
  aoTirar,
  aoDesfazer,
  aoAbrir,
  aoFechar,
}: {
  item: ItemDaFicha;
  aberto: boolean;
  contando: boolean;
  /** A recusa do servidor para este campo. */
  recusa: string | null;
  ver: VerNoPapel | null;
  marcado: boolean;
  /** A foto da página que saiu cortada: tirar de novo só ela. */
  aoTirarDeNovo: (() => void) | null;
  aoMudar: (textos: Record<string, string>) => void;
  /** Uma das duas leituras: preenche e fecha. */
  aoEscolher: (textos: Record<string, string>) => void;
  aoTirar: () => void;
  aoDesfazer: () => void;
  aoAbrir: () => void;
  aoFechar: () => void;
}) {
  const base = useId();
  const { campo, chave, rotulo, lido, pergunta, agora, edicao } = item;
  const partes = partesParaPreencher(campo);
  const editados = edicao && 'textos' in edicao ? edicao.textos : null;
  const textos = { ...textosDasPartes(campo, editados ? undefined : (lido ?? agora)?.partes), ...editados };
  const vazio = emBranco(textos);
  const respondida = !!editados && !vazio;
  const editando = aberto || (!!pergunta && !respondida);
  const fora = (!!edicao && 'tirado' in edicao) || (!!lido && !!editados && vazio);
  /** O que vale agora: o texto do servidor. Enquanto a conta não volta, o da leitura que a pessoa escolheu. */
  const escolhida = pergunta?.leituras?.find((l) => JSON.stringify(textosDasPartes(campo, l.partes)) === JSON.stringify(textos));
  const mostrado = edicao ? (agora ?? null) : (lido ?? agora);
  const onde = mostrado?.origem === 'papel' ? mostrado.onde : (pergunta?.onde ?? null);

  const botaoVer = ver && (
    <button type="button" aria-pressed={ver.marca ? marcado : undefined} aria-label={`${ver.rotulo}: ${rotulo}`} onClick={ver.acao} className={LINK}>
      {ver.rotulo}
    </button>
  );

  if (!editando)
    return (
      <li id={`campo-${chave}`} className="scroll-my-4 border-b border-border py-2 last:border-b-0">
        <h4 className={`text-sm font-bold ${texto2}`}>{rotulo}</h4>
        <p className={`break-words text-base ${fora ? 'line-through opacity-70' : ''}`}>{fora ? lido?.texto : (mostrado?.texto ?? escolhida?.texto ?? 'Fazendo a conta…')}</p>
        <div className="flex flex-wrap items-center gap-x-3 text-sm">
          {fora ? (
            <span className={texto2}>Fora do que vai ser guardado.</span>
          ) : (
            <>
              {onde && <span className={texto2}>{onde}</span>}
              {mostrado?.duasVezes && <Selo tom="ok">Lido 2 vezes, igual</Selo>}
              {edicao && <Selo tom="info">Preenchido por você</Selo>}
              {botaoVer}
            </>
          )}
          {!fora && (
            <button type="button" aria-label={`Mudar: ${rotulo}`} onClick={aoAbrir} className={LINK}>
              Mudar
            </button>
          )}
          {edicao && (lido || pergunta) && (
            <button type="button" onClick={aoDesfazer} className={LINK}>
              {fora ? 'Pôr de volta' : lido ? 'Voltar ao que eu li' : 'Desfazer'}
            </button>
          )}
        </div>
      </li>
    );

  const idErro = `${base}-erro`;
  const idTexto = `${base}-texto`;
  const descrita = [recusa ? idErro : null, pergunta && !respondida ? idTexto : null].filter(Boolean).join(' ') || undefined;
  const uma = partes.length === 1;
  return (
    <li id={`campo-${chave}`} className="scroll-my-4 border-b border-border py-3 last:border-b-0">
      <fieldset className="min-w-0 space-y-2">
        <legend className={`text-sm font-bold ${texto2}`}>{rotulo}</legend>
        {pergunta && !respondida && (
          <div className="space-y-1">
            <Selo tom="aviso" quebrar>
              {NAO_LI[pergunta.motivo]}
            </Selo>
            <p id={idTexto} className="break-words text-sm">
              {pergunta.texto}
              {pergunta.onde ? ` ${pergunta.onde}.` : ''}
            </p>
          </div>
        )}
        {pergunta && !respondida && !!pergunta.leituras?.length && (
          <div className="flex flex-wrap gap-2" role="group" aria-label={`O que eu li em ${rotulo}`}>
            {pergunta.leituras.map((l) => (
              <Button key={l.texto} type="button" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal text-left" onClick={() => aoEscolher(textosDasPartes(campo, l.partes))}>
                É {l.texto}
              </Button>
            ))}
          </div>
        )}
        <div className={`grid grid-cols-1 gap-3 ${uma ? '' : 'sm:grid-cols-2'}`}>
          {partes.map((p) => (
            <div key={p.chave} className="min-w-0 space-y-1">
              <Label htmlFor={`${base}-${p.chave}`} className={uma && p.nome === rotulo ? 'sr-only' : undefined}>
                {p.nome}
              </Label>
              <Caixa id={`${base}-${p.chave}`} parte={p} valor={textos[p.chave] ?? ''} ruim={!!recusa} descrita={descrita} aoMudar={(v) => aoMudar({ ...textos, [p.chave]: v })} />
            </div>
          ))}
        </div>
        {recusa && (
          <p id={idErro} role="alert" className="break-words text-sm font-semibold">
            {recusa}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3">
          {aberto && (
            <Button type="button" variant="outline" size="sm" disabled={!!recusa || contando} onClick={vazio && !lido ? aoTirar : aoFechar}>
              Pronto
            </Button>
          )}
          {botaoVer}
          {aoTirarDeNovo && !respondida && (
            <button type="button" onClick={aoTirarDeNovo} className={LINK}>
              Tirar de novo a página {pergunta?.pagina}
            </button>
          )}
          {edicao && (lido || (pergunta && respondida)) ? (
            <button type="button" onClick={aoDesfazer} className={LINK}>
              {lido ? 'Voltar ao que eu li' : 'Desfazer'}
            </button>
          ) : null}
          {(lido || (!pergunta && aberto)) && (
            <button type="button" aria-label={`Tirar: ${rotulo}`} onClick={aoTirar} className={LINK}>
              Tirar
            </button>
          )}
        </div>
      </fieldset>
    </li>
  );
}
