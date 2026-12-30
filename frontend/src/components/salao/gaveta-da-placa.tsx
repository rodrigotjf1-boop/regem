'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { CampoDaFoto, DialogoDaFoto, useFoto } from '@/components/manutencao/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { BotaoDaLinha, CorpoDaGaveta, Dica, Linha, LINHAS, useBaixarPdf, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { api, type ApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { CAMINHO_DO_CARDAPIO, diaInteiro, FALTA_NA_ARTE, fraseDaFotoGuardada, quandoRefazer, topoDaPlaca, type FotoNaGaveta, type GavetaDaPlaca as Placa } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { AFaixa, ALei, mudouNoMeio } from './pecas';

// A GAVETA DE UMA PLACA: o que a lei diz, onde fica, a arte pronta para imprimir e as fotos. A arte de quem mostra preço sai do Cardápio de
// papel, que já a faz. A foto só prova que a placa está lá: ninguém a lê.

const CORPO = 'salao-placa';
const LINK_DO_PE = cn(buttonVariants({ variant: 'outline' }), BOTAO_DO_PE);
type Aberto = { o: 'arte' } | { o: 'foto' } | { o: 'velha' | 'tirar' | 'ver'; foto: FotoNaGaveta } | null;

export function GavetaDaPlaca({
  placa,
  lojaId,
  nome,
  voltarPara,
  aoFechar,
  aoMudar,
}: {
  placa: string;
  lojaId: string;
  nome: string;
  voltarPara: string;
  aoFechar: () => void;
  /** A lista conta de novo. */
  aoMudar: () => void;
}) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiSalao.placa(placa, lojaId), 'Não consegui abrir esta placa agora. As fotos estão guardadas.');
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = () => setAberto(null);
  const gravou = (frase: string) => (nova: Placa) => {
    fechar();
    toast.success(frase);
    trocar(nova);
    aoMudar();
  };
  const mudou = (e: ApiError) =>
    mudouNoMeio(e, {
      aoFechar: fechar,
      reler: () => {
        carregar();
        aoMudar();
      },
    });
  const pedeFoto = !!g && g.situacao !== 'conferindo' && g.situacao !== 'ok';

  return (
    <>
      <Gaveta
        titulo={nome}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {g?.folha ? (
              <Link href="/produtos" className={LINK_DO_PE}>
                Abrir o cardápio de papel
              </Link>
            ) : (
              g?.arte && (
                <Button type="button" variant={g.situacao === 'falta' || g.situacao === 'trocar' ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'arte' })}>
                  Ver a arte
                </Button>
              )
            )}
            {g?.podeGravar && (
              <Button type="button" variant={pedeFoto && (g.folha || g.situacao === 'foto') ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'foto' })}>
                Mandar a foto
              </Button>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Abrindo a placa" tentar={carregar}>
          {(p) => (
            <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none">
              <p className="break-words text-sm">{p.loja}</p>
              <AFaixa faixa={topoDaPlaca(p)} />
              <Secao titulo="O que a lei diz">{p.regra ? <ALei regra={p.regra} /> : <Dica>A DMS está lendo esta regra na fonte. Quando terminar, ela aparece aqui.</Dica>}</Secao>
              <Secao titulo="Onde fica">
                <p className="break-words text-sm">{p.onde}.</p>
              </Secao>
              <Secao titulo="Quando refazer">
                <p className="break-words text-sm">{quandoRefazer(p)}</p>
                {p.folha && (
                  <Dica>
                    O papel sai de {CAMINHO_DO_CARDAPIO}, no botão &ldquo;Cardápio de papel&rdquo;. Depois de trocar na loja, mande a foto.
                  </Dica>
                )}
              </Secao>
              <Secao titulo="As fotos">
                {p.fotos.length === 0 ? (
                  <Dica>Nenhuma foto ainda.</Dica>
                ) : (
                  <ul className={LINHAS}>
                    {p.fotos.map((f) => (
                      <Linha key={f.id} titulo={[`Foto de ${diaInteiro(f.dia)}`, f.porNome].filter(Boolean).join(', ')} detalhe={fraseDaFotoGuardada(f)}>
                        {f.ref && <BotaoDaLinha rotulo="Ver a foto" de={diaInteiro(f.dia)} aoClicar={() => setAberto({ o: 'ver', foto: f })} />}
                        {p.podeGravar && f.vale && !f.velhaMotivo && <BotaoDaLinha rotulo="Ficou velha" de={diaInteiro(f.dia)} aoClicar={() => setAberto({ o: 'velha', foto: f })} />}
                        {p.podeGravar && f.ref && <BotaoDaLinha rotulo="Tirar daqui" de={diaInteiro(f.dia)} aoClicar={() => setAberto({ o: 'tirar', foto: f })} />}
                      </Linha>
                    ))}
                  </ul>
                )}
              </Secao>
            </div>
          )}
        </CorpoDaGaveta>
      </Gaveta>
      {g && aberto?.o === 'arte' && <Arte p={g} aoFechar={fechar} />}
      {g && aberto?.o === 'foto' && <MandarFoto p={g} aoFechar={fechar} aoGravar={gravou(`Guardada. A próxima é daqui a ${g.meses} meses.`)} aoErro={mudou} />}
      {g && aberto?.o === 'velha' && <FicouVelha p={g} foto={aberto.foto} aoFechar={fechar} aoGravar={gravou('Anotado. Falta a foto nova.')} aoErro={mudou} />}
      {g && aberto?.o === 'tirar' && <TirarFoto p={g} foto={aberto.foto} aoFechar={fechar} aoGravar={gravou('Foto apagada.')} aoErro={mudou} />}
      {aberto?.o === 'ver' && aberto.foto.ref && <DialogoDaFoto titulo={`${nome}, foto de ${diaInteiro(aberto.foto.dia)}`} endereco={aberto.foto.ref} aoFechar={fechar} />}
    </>
  );
}

function Arte({ p, aoFechar }: { p: Placa; aoFechar: () => void }) {
  const pdf = useBaixarPdf('Não consegui montar a arte agora.');
  const linhas = p.arte?.linhas ?? null;
  const falta = p.arte?.falta ?? null;
  return (
    <Dialogo
      titulo="A arte para imprimir"
      aoFechar={aoFechar}
      voltarPara={CORPO}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          {linhas && (
            <Button
              type="button"
              className={BOTAO_DO_PE}
              disabled={pdf.baixando}
              onClick={() =>
                void pdf.baixar(async () => {
                  const arquivo = await apiSalao.arte(p.placa, p.lojaId);
                  toast.success('Baixado. Depois de colar, mande a foto.');
                  return arquivo;
                })
              }
            >
              {pdf.baixando ? 'Montando…' : 'Baixar o PDF'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {linhas ? (
          <>
            <div className="space-y-2 rounded-md border-2 border-foreground bg-card p-4 text-center">
              <b className="block break-words font-display text-base">{p.nome}</b>
              {linhas.map((l, i) => (
                <p key={i} className="break-words">
                  {l}
                </p>
              ))}
            </div>
            <Pares>
              <Par rotulo="Onde pôr">{p.onde}</Par>
              <Par rotulo="Papel">A4, em preto e branco</Par>
            </Pares>
            <Dica>O texto segue a lei. Depois de colar, mande a foto.</Dica>
          </>
        ) : (
          <p className="break-words">{falta ? FALTA_NA_ARTE[falta] : 'Esta placa ainda não tem arte pronta.'}</p>
        )}
        {p.arte?.dica && <Dica>{p.arte.dica}</Dica>}
      </div>
    </Dialogo>
  );
}

type DoDialogo = { p: Placa; aoFechar: () => void; aoGravar: (nova: Placa) => void; aoErro: (e: ApiError) => boolean };

function MandarFoto({ p, aoFechar, aoGravar, aoErro }: DoDialogo) {
  const envio = useEnvio();
  const [ref, setRef] = useState('');
  const f = useFoto<{ url: string }>({ mandar: (arquivo) => api.upload(arquivo) as Promise<{ url: string }>, aoChegar: (r) => setRef(r.url), semFoto: 'Tente de novo daqui a pouco.' });
  const enviar = () => {
    if (!ref) return;
    const oQue = { lojaId: p.lojaId, fotoRef: ref };
    void envio.mandar(oQue, (id) => apiSalao.porFoto(p.placa, { ...oQue, id }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Mandar a foto" confirmar="Guardar" pronto={!!ref} voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words">
        {p.nome}, {p.loja}.
      </p>
      <CampoDaFoto
        f={f}
        rotulo="Tirar a foto"
        indo="Enviando a foto…"
        dito="A foto chegou. Falta guardar."
        dica="A placa inteira, no lugar dela. Sem cliente na foto: se aparecer alguém, tire outra."
        focoInicial
        aoTirar={() => setRef('')}
      />
    </QuadroDoEnvio>
  );
}

function FicouVelha({ p, foto, aoFechar, aoGravar, aoErro }: DoDialogo & { foto: FotoNaGaveta }) {
  const id = useId();
  const envio = useEnvio();
  const [motivo, setMotivo] = useState('');
  const certo = motivo.trim();
  const enviar = () => {
    if (certo.length < 3) return;
    const corpo = { lojaId: p.lojaId, motivo: certo };
    void envio.mandar(corpo, () => apiSalao.fotoVelha(foto.id, corpo), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="O papel ficou velho" confirmar="Guardar" pronto={certo.length >= 3} voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-motivo`}>O que mudou</Label>
        <textarea
          id={`${id}-motivo`}
          rows={3}
          maxLength={200}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="Exemplo: a placa caiu, ou saiu uma edição nova"
          className={AREA_DE_TEXTO}
          data-foco-inicial
        />
      </div>
      <Dica>A placa volta para a lista do que trocar, até a foto nova chegar.</Dica>
    </QuadroDoEnvio>
  );
}

function TirarFoto({ p, foto, aoFechar, aoGravar, aoErro }: DoDialogo & { foto: FotoNaGaveta }) {
  const envio = useEnvio();
  const corpo = { lojaId: p.lojaId };
  return (
    <QuadroDoEnvio
      titulo="Tirar a foto daqui"
      confirmar="Apagar a foto"
      pronto
      perigo
      voltarPara={CORPO}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar({ foto: foto.id }, () => apiSalao.tirarFoto(foto.id, corpo), aoGravar, aoErro)}
    >
      <p className="break-words">
        A foto de {diaInteiro(foto.dia)} é apagada e não volta. Use quando apareceu alguém, ou quando a foto é de outra placa.
        {foto.vale && ' A placa passa a contar pela foto de antes, se houver.'}
      </p>
    </QuadroDoEnvio>
  );
}
