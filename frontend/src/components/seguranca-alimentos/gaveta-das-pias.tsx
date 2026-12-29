'use client';

import { useId, useState } from 'react';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { CampoDaFoto, DialogoDaFoto, useFoto } from '@/components/manutencao/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { api, handleApiError, type ApiError } from '@/lib/api';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import type { Loja, PiaNaTela, PiasNaTela } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { BotaoDaLinha, DeQuem, Dica, Linha, LINHAS, useBaixarPdf, useToque } from './pecas';

// O CARTAZ DE LAVAR AS MÃOS EM CADA PIA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, aba "Equipe e papéis"): a loja diz quais
// pias tem, imprime o cartaz e tira a foto dele no lugar. Sem a foto, a pia fica na lista do que falta.

const CORPO = 'equipe-pias';
type Aberto = { o: 'nome'; pia: PiaNaTela | null } | { o: 'foto' | 'ver'; pia: PiaNaTela } | null;
type Gravada = { feito: string; repetido: boolean; pias: PiasNaTela };

export function GavetaDasPias({
  loja,
  pias,
  podeGravar,
  voltarPara,
  aoFechar,
  aoTrocar,
}: {
  loja: Loja;
  pias: PiasNaTela;
  podeGravar: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoTrocar: (p: PiasNaTela) => void;
}) {
  const [aberto, setAberto] = useState<Aberto>(null);
  const { parado, tocar } = useToque();
  const pdf = useBaixarPdf('Não consegui montar o cartaz agora.');
  const lojaId = loja.id;

  const gravou = (r: Gravada) => {
    setAberto(null);
    toast.success(r.feito);
    aoTrocar(r.pias);
  };
  /** A pia mudou, ou saiu da lista: a gaveta mostra as de agora. */
  const mudou = (e: ApiError): boolean => {
    const { pias: agora } = doErro<{ pias: PiasNaTela }>(e);
    if (e.code !== 'MUDOU' && e.code !== 'PIA_NAO_ENCONTRADA') return false;
    setAberto(null);
    toast.error(handleApiError(e), 9000);
    if (agora) aoTrocar(agora);
    return true;
  };
  return (
    <>
      <Gaveta
        titulo="Cartaz de lavar as mãos"
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={pdf.baixando} onClick={() => void pdf.baixar(() => apiEquipe.cartaz(lojaId))}>
              {pdf.baixando ? 'Montando…' : 'Imprimir o cartaz'}
            </Button>
            {podeGravar && (
              <Button type="button" className={BOTAO_DO_PE} disabled={parado} onClick={() => setAberto({ o: 'nome', pia: null })}>
                Outra pia
              </Button>
            )}
          </>
        }
      >
        <div id={CORPO} tabIndex={-1} className="space-y-4 text-sm focus:outline-none">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words">{loja.nome}</span>
            <Selo tom={pias.situacao === 'ok' ? 'ok' : 'aviso'}>{pias.chip}</Selo>
          </div>
          <Faixa tom="info" titulo={pias.texto}>
            O cartaz fica em cada pia em que a equipe lava as mãos: a da cozinha e a do banheiro dela.
          </Faixa>
          {pias.lista.length === 0 ? (
            <Dica>{podeGravar ? 'Diga quais são as pias da loja, uma por uma.' : 'Ninguém disse ainda quais são as pias da loja.'}</Dica>
          ) : (
            <ul className={LINHAS}>
              {pias.lista.map((p) => (
                <Linha key={p.id} titulo={p.nome} detalhe={p.texto}>
                  {p.foto && <BotaoDaLinha rotulo="Ver a foto" de={p.nome} aoClicar={() => setAberto({ o: 'ver', pia: p })} />}
                  {podeGravar && (
                    <>
                      <BotaoDaLinha rotulo={p.foto ? 'Trocar a foto' : 'Tirar a foto'} de={p.nome} tom={p.foto ? 'outline' : 'default'} ocupado={parado} aoClicar={() => setAberto({ o: 'foto', pia: p })} />
                      <BotaoDaLinha rotulo="Mudar o nome" de={p.nome} ocupado={parado} aoClicar={() => setAberto({ o: 'nome', pia: p })} />
                      <BotaoDaLinha rotulo="Tirar da lista" de={p.nome} ocupado={parado} aoClicar={() => void tocar(() => apiEquipe.tirarPia(p.id, { lojaId, versao: p.versao }), gravou, mudou)} />
                    </>
                  )}
                </Linha>
              ))}
            </ul>
          )}
        </div>
      </Gaveta>
      {aberto?.o === 'nome' && <NomeDaPia key={aberto.pia?.id ?? 'nova'} pia={aberto.pia} lojaId={lojaId} aoFechar={() => setAberto(null)} aoGravar={gravou} aoErro={mudou} />}
      {aberto?.o === 'foto' && <FotoDaPia key={aberto.pia.id} pia={aberto.pia} lojaId={lojaId} aoFechar={() => setAberto(null)} aoGravar={gravou} aoErro={mudou} />}
      {aberto?.o === 'ver' && aberto.pia.foto && <DialogoDaFoto titulo={`O cartaz: ${aberto.pia.nome}`} endereco={aberto.pia.foto} aoFechar={() => setAberto(null)} />}
    </>
  );
}

function NomeDaPia({ pia, lojaId, aoFechar, aoGravar, aoErro }: { pia: PiaNaTela | null; lojaId: string; aoFechar: () => void; aoGravar: (r: Gravada) => void; aoErro: (e: ApiError) => boolean }) {
  const id = useId();
  const envio = useEnvio();
  const [nome, setNome] = useState(pia?.nome ?? '');
  const certo = nome.trim();
  const pronto = certo.length >= 2 && certo !== pia?.nome;
  const enviar = () => {
    if (!pronto) return;
    const oQue = { lojaId, nome: certo };
    void envio.mandar(oQue, () => (pia ? apiEquipe.mudarPia(pia.id, { ...oQue, versao: pia.versao }) : apiEquipe.incluirPia(oQue)), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo={pia ? 'Mudar o nome' : 'Outra pia'} confirmar="Guardar" pronto={pronto} voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-nome`}>Onde fica a pia</Label>
        <Input id={`${id}-nome`} autoComplete="off" maxLength={60} placeholder="Exemplo: cozinha, perto da chapa" value={nome} onChange={(e) => setNome(e.target.value)} data-foco-inicial />
      </div>
    </QuadroDoEnvio>
  );
}

function FotoDaPia({ pia, lojaId, aoFechar, aoGravar, aoErro }: { pia: PiaNaTela; lojaId: string; aoFechar: () => void; aoGravar: (r: Gravada) => void; aoErro: (e: ApiError) => boolean }) {
  const envio = useEnvio();
  const [ref, setRef] = useState('');
  const f = useFoto<{ url: string }>({ mandar: (arquivo) => api.upload(arquivo) as Promise<{ url: string }>, aoChegar: (r) => setRef(r.url), semFoto: 'Tente de novo daqui a pouco.' });
  const enviar = () => {
    if (!ref) return;
    const oQue = { lojaId, fotoRef: ref, versao: pia.versao };
    void envio.mandar(oQue, () => apiEquipe.fotoDaPia(pia.id, oQue), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="A foto do cartaz" confirmar="Guardar a foto" pronto={!!ref} voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem nome={pia.nome} />
      <p className="break-words">Fotografe o cartaz já no lugar, com a pia aparecendo. Sem gente na foto.</p>
      <CampoDaFoto f={f} rotulo="Tirar a foto" indo="Enviando a foto…" dito="A foto chegou. Falta guardar." focoInicial aoTirar={() => setRef('')} />
    </QuadroDoEnvio>
  );
}
