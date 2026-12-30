import { pacoteDisponivel } from '../pacote-contador/pacote.comum';
import { contaUmAcidente } from '../saude-trabalho/conta-acidente';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { dizOQueAPessoaTem } from '../saude-trabalho/so-datas';

/**
 * O QUE HOUVE COM ALGUÉM NÃO FICA COM O MISTER (fase SS4 de "Saúde e segurança do trabalho"). A pessoa conta na conversa, e o que vale fica na ficha do caso,
 * que só quem cuida dele abre. Fora dela, a frase que conta um acidente não vira anotação da memória, lembrete, recado do mural, exemplo do que ele aprendeu
 * nem lembrança de conversa antiga. Com a peça desligada, nada muda.
 */
export const contaAcidente = (texto: string | null | undefined): boolean => saudeESegurancaDisponivel() && contaUmAcidente(texto);
/** Na memória, que vai a toda conversa da empresa, não fica nem isso nem o que alguém tem. Também com o pacote do contador: é nele que se conta por que alguém ficou fora. */
export const naoFicaNaMemoria = (texto: string): boolean => contaAcidente(texto) || ((saudeESegurancaDisponivel() || pacoteDisponivel()) && dizOQueAPessoaTem(texto));
