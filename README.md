# Observatoire des laveries

[Explorer](https://guillaume-smbg.github.io/observatoire-laveries/#explorer) · [Comparer](https://guillaume-smbg.github.io/observatoire-laveries/#comparer) · [Simuler](https://guillaume-smbg.github.io/observatoire-laveries/#simuler) · [Données](https://guillaume-smbg.github.io/observatoire-laveries/#donnees) · [Méthode](docs/METHODOLOGIE.md)

Application statique indépendante sur GitHub Pages. Les chiffres actualisés et les dates figurent dans **Données**. Les adresses de commerces sont des pistes à vérifier sur place.

## Utilisation

- Dans **Explorer**, saisir une commune, un code postal ou une adresse, ou placer un point sur la carte. Les rayons sont de 300, 500 et 1 000 m. La liste est limitée à 50 secteurs espacés, avec un export séparé de tous les résultats.
- Dans **Comparer**, modifier le loyer et la fréquentation de six emplacements au plus. Les trois scénarios et les seuils utilisent le modèle détaillé de **Simuler**. Le dépôt de garantie est hors emprunt.
- Dans **Simuler**, régler les hypothèses par site ou les appliquer aux autres emplacements. La simulation libre sert de modèle aux nouveaux projets.
- Dans **Données**, accéder à la [vérification terrain](recensement.html), aux inventaires, aux statistiques, aux imports et à la sauvegarde complète. Les données saisies sont conservées dans le navigateur. Exporter le JSON avant de changer de poste ou de vider le stockage.
- Leaflet 1.9.4 est distribué sous licence [BSD 2 clauses](vendor/LICENSE). Les fonds OpenStreetMap, le géocodage IGN, les trajets Valhalla et les actualisations manuelles utilisent des services externes.
- Lancer localement avec `python3 -m http.server 4173`. Les tests se trouvent dans `tests/`. La liste des communes et codes postaux provient de l’API Géo au 21 décembre 2026.

## Audit du recensement — 18 novembre 2026

| Indicateur | Résultat | Interprétation |
|---|---:|---|
| Points géolocalisés dans OSM, 75 + 92 + 93 + 94 | **929** | Tous restent NON vérifiés en activité |
| Balise OSM indiquant le libre-service | 752 | Une déclaration communautaire, pas une visite |
| Nom OSM évoquant une laverie, sans balise explicite | 92 | Indice faible |
| OSM évoquant plutôt un pressing / non automatique | 61 | À exclure seulement après vérification |
| Points OSM non classés | 24 | Nature à déterminer |
| Paires de doublons OSM potentiels | 2 | Non fusionnés automatiquement |
| Nouveaux / retirés depuis la précédente extraction | 0 / 0 | Comparaison des identifiants OSM |
| Candidats administratifs SIRENE actifs 96.01B | **2 371** | Snapshot complet du 18/11/2026 ; comprend pressings, sièges et adresses non commerciales |
| Paires SIRENE à moins de 45 m d'un point OSM | 898 | Proximité, pas identité confirmée |
| Points OSM distincts avec candidat SIRENE proche | 744 | Proximité, pas identité confirmée |
| Candidats SIRENE sans OSM proche, avec nom commercial évocateur | **85** | Pistes prioritaires de vérification manuelle |
| Quartiers INSEE IRIS | 2 695 | Statistiques officielles RP 2022 |
| Candidats des trois annuaires après rapprochement | **1 658** | NON vérifiés : doublons et commerces fermés possibles |
| Localisés via annuaires / IGN-BAN | **1 479 + 44 = 1 523** | Coordonnées de fiches / adresses, pas preuve de commerces |
| Non géolocalisés faute de preuve suffisante | **135** | Pas de marqueur inventé |
| Contrôles à prioriser A / B / C | **384 / 641 / 633** | Niveaux de charge de vérification, pas certitude d’existence |

**Attention :** les nombres de sources indépendantes ne s'additionnent pas. Le code NAF 96.01B recouvre aussi des pressings et des adresses administratives. Aucun résultat Google Places n'est aspiré ou stocké : les liens Google Maps servent à un contrôle humain. L'indice économique reste expérimental et ne constitue pas un prévisionnel de CA observé.

## Flux de données et publication

- `.github/workflows/refresh-geofabrik.yml` : extraction OSM hebdomadaire depuis un nouvel extrait PBF, source, audit de doublons et variations.
- `.github/workflows/merge-directories.yml` : extraction limitée aux pages d'annuaires autorisées par robots.txt, rapprochement prudent des adresses, contrôle des trous de couverture et publication de la liste des candidats.
- `.github/workflows/geocode-candidates.yml` : géocodage gratuit IGN/BAN des fiches sans position, avec refus des correspondances insuffisamment précises.
- `.github/workflows/refresh-sirene.yml` : nouvelle recherche SIRENE, contrôle de diffusion, recoupement spatial et rapport de couverture.
- `.github/workflows/refresh-data.yml` : statistiques officielles INSEE IRIS.
- `.github/workflows/opportunities.yml` : recalcul reproductible hebdomadaire des cercles démographiques et des 50 zones IRIS à explorer, depuis les données à jour.
- `.github/workflows/pages.yml` : hébergement GitHub Pages et déploiement automatiquement déclenché par les nouveaux commits.
- `.github/workflows/check.yml`, `.github/workflows/browser.yml` : qualité de code et navigation.

Toutes les sources sont datées et référencées. Les fichiers défaillants ne doivent pas être remplacés par des données inventées.

## Limites restantes

Un inventaire **exhaustif et confirmé** nécessite des recherches Google manuelles, des appels aux exploitants ou des visites, en particulier pour les 85 pistes SIRENE à nom évocateur absentes d'OSM. Les indices IRIS utilisent des points représentatifs et des distances à vol d'oiseau, pas des parcours piétons. La simulation n'inclut pas de devis vérifiés, de modèle de CA calibré ou de fiscalité exhaustive. Les vérifications locales du navigateur ne sont pas une base partagée. Les zones étudiées sont des points représentatifs d'IRIS, pas des locaux disponibles ; les chiffres dans les cercles sont des estimations surfaciques et non des données d'adresse. Les isochrones piétons 5/10/15 min sont disponibles seulement à la demande via un service de démonstration externe : ils ne sont pas utilisés pour calculer le score, et leur disponibilité n’est pas garantie. Aucun recensement terrain exhaustif n’a été effectué.

Sources : © contributeurs OpenStreetMap (ODbL), INSEE recensement et SIRENE, contours IRIS IGN/Insee via Région Île-de-France, API Géo. Voir la [documentation méthodologique](docs/METHODOLOGIE.md).
