'use client';

import { useState } from 'react';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import type { AnotadoNaPessoa, GavetaDaPessoa as Pessoa } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { AnotarOCurso, AnotarOExame, MandarOCurso } from './dialogos-da-pessoa';
import { AFaixa, BotaoDaLinha, CorpoDaGaveta, Dica, Fonte, Linha, LINHAS, tratarOQueMudou, useGaveta, useToque } from './pecas';

// A GAVETA DA PESSOA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, aba "Equipe e papéis"): o curso, a data do exame e "Tirar da
// comida hoje". Do exame só entra a data, e o dia fora da comida não tem motivo: não há onde escrever nenhum dos dois.

const CORPO = 'equipe-pessoa';
type Dialogo = 'curso' | 'mandar' | 'exame' | null;

export function GavetaDaPessoa({
  id,
  lojaId,
  leCertificado,
  voltarPara,
  aoFechar,
  aoMudar,
}: {
  id: string;
  lojaId: string;
  leCertificado: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiEquipe.pessoa(id, lojaId), 'Não consegui abrir esta pessoa agora. Nada mudou.');
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const { parado, tocar } = useToque();

  const gravou = (r: AnotadoNaPessoa) => {
    setDialogo(null);
    aoMudar();
    toast.success(r.feito);
    if (r.gaveta) trocar(r.gaveta);
    else aoFechar();
  };
  const mudou = (e: ApiError): boolean =>
    tratarOQueMudou<Pessoa>(e, {
      trocar,
      reler: carregar,
      aoFechar: () => {
        setDialogo(null);
        aoMudar();
      },
    });
  const direto = (chamar: () => Promise<AnotadoNaPessoa>) => void tocar(chamar, gravou, mudou);

  return (
    <>
      <Gaveta
        titulo={g?.nome ?? 'Pessoa'}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {g && g.acao === 'curso' && g.pode.mandar && (
              <Button type="button" className={BOTAO_DO_PE} disabled={parado} onClick={() => setDialogo('mandar')}>
                Mandar o curso
              </Button>
            )}
            {g && g.acao === 'exame' && g.pode.exameNao === null && (
              <Button type="button" className={BOTAO_DO_PE} disabled={parado} onClick={() => setDialogo('exame')}>
                Anotar a data do exame
              </Button>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Carregando a pessoa" tentar={carregar}>
          {(p) => (
            <div id={CORPO} tabIndex={-1} className="space-y-4 text-sm focus:outline-none">
              <p className="break-words">{[p.funcao, p.loja.nome].filter(Boolean).join(' · ')}</p>
              <AFaixa faixa={p.topo} />
              {!p.pode.anotar && p.pode.porque && <Dica>{p.pode.porque}</Dica>}
              <Secao titulo="O curso">
                <Pares>
                  <Par rotulo="Feito em">{p.curso.feitoEm}</Par>
                  {p.curso.horas && <Par rotulo="Horas">{p.curso.horas}</Par>}
                  {p.curso.papel && <Par rotulo="Certificado">{p.curso.papel}</Par>}
                  <Par rotulo="O que a regra pede">
                    {p.curso.pede}
                    <Fonte texto={p.curso.fonte} />
                  </Par>
                </Pares>
                {p.curso.mandado && <p className="break-words font-semibold">{p.curso.mandado}</p>}
                <Dica>O curso pode ser a distância. Quem escolhe é você. O certificado quem dá é a escola.</Dica>
                <div className="flex flex-wrap gap-2">
                  {p.pode.anotar && (
                    <BotaoDaLinha rotulo="Anotar o curso" de={p.nome} ocupado={parado} aoClicar={() => setDialogo('curso')} />
                  )}
                  {p.pode.mandar && p.acao !== 'curso' && <BotaoDaLinha rotulo="Mandar o curso" de={p.nome} ocupado={parado} aoClicar={() => setDialogo('mandar')} />}
                </div>
                {p.curso.todos.length > 0 && (
                  <div>
                    <h4 className="mb-1 font-semibold">O que está anotado</h4>
                    <ul className={LINHAS}>
                      {p.curso.todos.map((c) => (
                        <Linha key={c.id} titulo={`${c.dia}, ${c.horas}`} detalhe={[c.papel, c.quem && `anotado por ${c.quem}`].filter(Boolean).join(' · ')}>
                          {p.pode.anotar && (
                            <BotaoDaLinha
                              rotulo="Desfazer"
                              de={`o curso de ${c.dia}`}
                              ocupado={parado}
                              aoClicar={() => direto(() => apiEquipe.desfazerCurso(c.id, { lojaId, versao: p.versao }))}
                            />
                          )}
                        </Linha>
                      ))}
                    </ul>
                  </div>
                )}
              </Secao>
              <Secao titulo="O exame">
                <Pares>
                  <Par rotulo="Último">{p.exame.ultimo}</Par>
                  {p.exame.ate && <Par rotulo="Vale até">{p.exame.ate}</Par>}
                  <Par rotulo="O que a regra pede">
                    {p.exame.pede}
                    <Fonte texto={p.exame.fonte} />
                  </Par>
                </Pares>
                <Dica>{p.exame.aviso}</Dica>
                {p.pode.exameNao ? (
                  <Dica>{p.pode.exameNao}</Dica>
                ) : (
                  p.acao !== 'exame' && <BotaoDaLinha rotulo="Anotar a data do exame" de={p.nome} ocupado={parado} aoClicar={() => setDialogo('exame')} />
                )}
              </Secao>
              <Secao titulo="Hoje">
                {p.hoje.fora ? (
                  <>
                    <p className="break-words font-semibold">{p.hoje.fora.frase}</p>
                    {p.pode.mandar && (
                      <BotaoDaLinha
                        rotulo="Voltou para a comida"
                        de={p.nome}
                        ocupado={parado}
                        aoClicar={() => p.hoje.fora && direto(((fora) => () => apiEquipe.voltou(p.id, { lojaId, fora }))(p.hoje.fora.id))}
                      />
                    )}
                  </>
                ) : (
                  <>
                    <p className="break-words">
                      Ferida na mão, tosse ou mal-estar: a pessoa sai da comida enquanto durar. Eu anoto só o dia, sem o motivo.
                      <Fonte texto={p.hoje.fonte} />
                    </p>
                    {p.pode.mandar && (
                      <BotaoDaLinha
                        rotulo="Tirar da comida hoje"
                        de={p.nome}
                        ocupado={parado}
                        aoClicar={() => {
                          const pedido = uuid();
                          direto(() => apiEquipe.tirarDaComida(p.id, { lojaId, pedido }));
                        }}
                      />
                    )}
                  </>
                )}
              </Secao>
            </div>
          )}
        </CorpoDaGaveta>
      </Gaveta>
      {g && dialogo === 'curso' && (
        <AnotarOCurso p={g} lojaId={lojaId} leCertificado={leCertificado} voltarPara={CORPO} aoFechar={() => setDialogo(null)} aoGravar={gravou} aoErro={mudou} />
      )}
      {g && dialogo === 'mandar' && (
        <MandarOCurso
          pessoas={[{ id: g.id, nome: g.nome }]}
          lojaId={lojaId}
          voltarPara={CORPO}
          aoFechar={() => setDialogo(null)}
          aoMandar={(feito) => {
            setDialogo(null);
            toast.success(feito);
            aoMudar();
            carregar();
          }}
        />
      )}
      {g && dialogo === 'exame' && (
        <AnotarOExame
          pessoaId={g.id}
          voltarPara={CORPO}
          aoFechar={() => setDialogo(null)}
          aoGravar={(feito) => {
            setDialogo(null);
            toast.success(feito);
            aoMudar();
            carregar();
          }}
        />
      )}
    </>
  );
}
