IBM code page mapping tables in the form ICU publishes them (.ucm), gzipped, used by the code page tests.

Sources (unmodified copies):
- https://github.com/unicode-org/icu  icu4c/source/data/mappings   (all but the four below)
- https://github.com/unicode-org/icu-data  charset/data/ucm        (ibm-833, ibm-836, ibm-1027, ibm-28709)

ICU and its data are published under the Unicode License; the copyright notices stay in the files.
scripts/gen-codepages.mjs turns these files into src/engine/codepages.tier1.generated.ts and
src/engine/dbcs/*.generated.ts; test/helpers/ucm.ts reads them again, independently of the generator.
