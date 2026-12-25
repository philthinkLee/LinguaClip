// One resident en-US decoder per import. Each input is a UTF-8 header
// "<samples> <words>\n", then exactly that many little-endian i16 samples.
// Neither transcripts nor audio are passed via process arguments or logs.
#include <pocketsphinx.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int16_t pcm[16000 * 120];
static char line[16384];

int main(int argc, char **argv) {
  if (argc != 3 && argc != 4) return 1;
  ps_config_t *config = ps_config_init(NULL);
  if (!config) return 1;
  ps_config_set_str(config, "hmm", argv[1]);
  ps_config_set_str(config, "dict", argv[2]);
  ps_config_set_str(config, "loglevel", "ERROR");
  ps_config_set_bool(config, "bestpath", argc == 4);
  if (argc == 4) ps_config_set_str(config, "lm", argv[3]);
  // The transcript already constrains the search. Allow the pronunciation
  // alternatives to survive moderate timing/intonation differences.
  if (argc == 3) {
    ps_config_set_float(config, "beam", 1e-110);
    ps_config_set_float(config, "pbeam", 1e-110);
    ps_config_set_float(config, "wbeam", 1e-85);
    ps_config_set_bool(config, "fsgusealtpron", 1);
  }
  ps_config_set_float(config, "samprate", 16000);
  ps_config_set_int(config, "frate", 100);
  ps_decoder_t *ps = ps_init(config);
  ps_config_free(config);
  if (!ps) return 2;
  while (fgets(line, sizeof(line), stdin)) {
    char *end = strchr(line, '\n');
    if (!end) return 3;
    *end = '\0';
    unsigned long n = strtoul(line, &end, 10);
    if (*end != ' ' || n == 0 || n > sizeof(pcm)/sizeof(*pcm)) return 3;
    if (fread(pcm, sizeof(*pcm), n, stdin) != n) return 3;
    if ((argc == 4 || ps_set_align_text(ps, end + 1) == 0) && ps_start_utt(ps) == 0) {
      int decoded = ps_process_raw(ps, pcm, n, 0, 1);
      if (ps_end_utt(ps) == 0 && decoded >= 0) {
        for (ps_seg_t *seg = ps_seg_iter(ps); seg; seg = ps_seg_next(seg)) {
          const char *word = ps_seg_word(seg);
          if (!word || word[0] == '<' || word[0] == '[') continue;
          int first, last;
          ps_seg_frames(seg, &first, &last);
          // PocketSphinx emits an inclusive end at 100 frames/sec.
          printf("%s %d %d ", word, first * 10, (last + 1) * 10);
        }
      }
    }
    putchar('\n');
    fflush(stdout);
  }
  ps_free(ps);
  return 0;
}
