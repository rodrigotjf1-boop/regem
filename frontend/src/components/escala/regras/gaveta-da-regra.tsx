'use client';

import { useId, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { SkeletonList } from '@/components/ui/skeleton';
import { texto2 } from '@/components/ui/lista';
import { CampoData, CamposDaRegra, faltaNaRegra, paramsIniciais } from './campos-da-regra';
import { ConversaDaEscala } from '@/components/escala/conversa/conversa-da-escala';
import { useEstadoDaConversa } from '@/components/escala/conversa/usar-conversa';
import { textoDoGuardado, type ItemDaConversa } from '@/lib/conversa-da-escala';
import { origemDaRegra, type Forca, type RegraDaEscala, type RegrasDaEscala, type TipoDeRegra } from '@/lib/regras-da-escala';

// A gaveta "Nova regra" / "Regra da escala" (protótipo `mockups/regem-escala-pela-conversa.html`). Com a conversa ligada na loja, a
// regra nova começa por "Escreva como você fala" (fase E4); sem ela, pelo formulário (E1). Mudar leva a versão que a tela mostrou
// (409 = outra pessoa mudou no meio) e criar leva a loja que a tela mostrou (o seletor de loja é um só para as abas — ERR-1018).

const LIMITE_DA_FRASE = 400;

export function GavetaDaRegra({
  dados,
  regra,
  aoFechar,
  aoSalvar,
  aoAbrirAtual,
}: {
  dados: RegrasDaEscala;
  /** Nula = regra nova. */
  regra: RegraDaEscala | null;
  aoFechar: () => void;
  /** A regra do formulário, ou nula quando vieram da conversa (`fato`: o que aconteceu, se uma delas é isso). */
  aoSalvar: (r: RegraDaEscala | null, fato?: string | null) => void;
  /** Outra pessoa mudou a regra: lê de novo e abre a de agora. */
  aoAbrirAtual: (id: string) => void;
}) {
  const id = useId();
  const [tipo, setTipo] = useState<TipoDeRegra>((regra?.tipo as TipoDeRegra) ?? 'nunca_juntas');
  const [params, setParams] = useState<Record<string, unknown>>(() => (regra ? { ...regra.params } : paramsIniciais('nunca_juntas')));
  const [forca, setForca] = useState<Forca>(regra?.forca ?? 'obrigatoria');
  const [valeDe, setValeDe] = useState<string | null>(regra?.valeDe ?? null);
  const [valeAte, setValeAte] = useState<string | null>(regra?.valeAte ?? null);
  const [frase, setFrase] = useState(regra?.frase ?? '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; mudou: boolean } | null>(null);
  const conversa = useEstadoDaConversa(!regra);
  const [itens, setItens] = useState<ItemDaConversa[]>([]);
  const pelaConversa = !regra && conversa.ligada;
  // Com a conversa andando, o formulário sai da frente: um botão de guardar só.
  const soConversa = pelaConversa && itens.length > 0;
  // Antes de saber se a conversa está ligada, a gaveta espera: o formulário não muda de lugar depois de aparecer.
  const esperando = !regra && !conversa.pronta;

  const doTipo = dados.tipos.find((t) => t.tipo === tipo);
  // O dia fechado e o fato já têm as próprias datas; o "vale de/até" é das outras.
  const temVale = tipo !== 'dia_fechado' && tipo !== 'fato';
  const falta = faltaNaRegra(tipo, params) ?? (temVale && valeDe && valeAte && valeAte < valeDe ? 'O "vale até" vem antes do "vale a partir de".' : null);

  async function salvar() {
    if (falta) {
      setErro({ texto: falta, mudou: false });
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      const corpo: Record<string, unknown> = {
        params,
        frase: frase.trim() || null,
        ...(doTipo?.forcaFixa ? {} : { forca }),
        ...(temVale ? { valeDe, valeAte } : {}),
      };
      const salva = regra
        ? await api.escalaMudarRegra(regra.id, { ...corpo, versao: regra.versao })
        : await api.escalaCriarRegra({ ...corpo, tipo, lojaId: dados.loja.id });
      toast.success(
        regra ? 'Regra salva. A escala publicada não muda; a próxima montagem e a conferência já usam.' : 'Regra guardada. A próxima montagem e a conferência já usam.',
      );
      aoSalvar(salva);
    } catch (e) {
      setErro({
        texto: e instanceof Error && e.message ? e.message : 'Não deu para salvar a regra agora.',
        mudou: e instanceof ApiError && e.code === 'REGRA_MUDOU',
      });
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Gaveta
      titulo={regra ? 'Regra da escala' : 'Nova regra'}
      aoFechar={aoFechar}
      media
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          {!soConversa && (
            <Button type="button" onClick={() => void salvar()} disabled={salvando || esperando}>
              {salvando ? 'Salvando…' : regra ? 'Salvar' : 'Guardar a regra'}
            </Button>
          )}
        </>
      }
    >
      {pelaConversa && conversa.estado && (
        <div className="mb-5 space-y-3">
          <ConversaDaEscala
            lojaId={dados.loja.id}
            itens={itens}
            aoMudar={setItens}
            restam={conversa.estado.restam}
            aoRestar={conversa.aoRestar}
            rotulo="Escreva como você fala"
            exemplo="Ex.: a Marta e a Rosa nunca podem folgar no mesmo dia"
            enviar={itens.length ? 'Enviar' : 'Ver o que o Regem entendeu'}
            aoGuardar={(g, fala) => {
              toast.success(textoDoGuardado(g));
              aoSalvar(null, fala.cartoes.find((c) => c.tipo === 'fato' && c.marcado && c.situacao === 'esperando')?.resumo ?? null);
            }}
            aoFecharPorta={conversa.ler}
          />
          {soConversa ? (
            <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 whitespace-normal" onClick={() => setItens([])}>
              Preencher pelo formulário
            </Button>
          ) : (
            <p className="font-display text-sm font-bold">Ou escolha o tipo</p>
          )}
        </div>
      )}
      {esperando && <SkeletonList rows={3} />}
      <form
        hidden={soConversa || esperando}
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!salvando) void salvar();
        }}
      >
        {regra ? (
          <div className="space-y-1">
            <p className="font-display text-base font-bold">{regra.nomeDoTipo}</p>
            {regra.resumo && <p className="text-sm">{regra.resumo}</p>}
            <p className={`text-xs ${texto2}`}>
              Criada {origemDaRegra(regra)}
              {regra.mudadoPorNome && regra.mudadoEm !== regra.criadoEm
                ? ` · última mudança por ${regra.mudadoPorNome}, ${new Date(regra.mudadoEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}`
                : ''}
              . O tipo não muda: para outro tipo, exclua esta e crie outra.
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-tipo`}>Tipo da regra</Label>
            <Select
              id={`${id}-tipo`}
              value={tipo}
              onChange={(e) => {
                const t = e.target.value as TipoDeRegra;
                setTipo(t);
                setParams(paramsIniciais(t));
                setErro(null);
              }}
            >
              {dados.tipos.map((t) => (
                <option key={t.tipo} value={t.tipo}>
                  {t.nome}
                </option>
              ))}
            </Select>
          </div>
        )}

        <CamposDaRegra tipo={tipo} valor={params} aoMudar={setParams} opcoes={dados.opcoes} />

        {!doTipo?.forcaFixa && (
          <div className="space-y-1.5" role="radiogroup" aria-labelledby={`${id}-forca`}>
            <p id={`${id}-forca`} className="text-sm font-medium">
              Vale como
            </p>
            {(
              [
                ['obrigatoria', 'Obrigatória: a conferência acusa quando não é cumprida.'],
                ['preferencia', 'Preferência: cumpre quando der, e a conferência diz quando não deu.'],
              ] as const
            ).map(([v, texto]) => (
              <label key={v} className="flex min-h-9 cursor-pointer items-start gap-2 text-sm">
                <input type="radio" name={`${id}-forca`} className="mt-1 h-4 w-4 flex-none accent-primary" checked={forca === v} onChange={() => setForca(v)} />
                <span className="min-w-0">{texto}</span>
              </label>
            ))}
          </div>
        )}

        {temVale && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <CampoData rotulo="Vale a partir de (vazio = já)" valor={valeDe} aoMudar={setValeDe} />
            <CampoData rotulo="Vale até (vazio = sempre)" valor={valeAte} aoMudar={setValeAte} />
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-frase`}>O que foi dito (opcional)</Label>
          <textarea
            id={`${id}-frase`}
            rows={2}
            maxLength={LIMITE_DA_FRASE}
            value={frase}
            onChange={(e) => setFrase(e.target.value)}
            placeholder="Ex.: a Marta e a Rosa nunca podem folgar no mesmo dia"
            className="flex w-full rounded-md border border-input bg-card px-3 py-2 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          />
          <p className={`text-xs ${texto2}`}>Fica guardado junto da regra, para lembrar por que ela existe.</p>
        </div>

        {erro && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
            <span className="min-w-0 flex-1 basis-56">{erro.texto}</span>
            {erro.mudou && regra && (
              <Button type="button" size="sm" variant="outline" onClick={() => aoAbrirAtual(regra.id)}>
                Abrir a de agora
              </Button>
            )}
          </div>
        )}
        {/* Enter num campo de data ou de texto salva, como nos outros cadastros. */}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Gaveta>
  );
}
