<!-- Create new version file with time stamp -->

//Note: be in the root directory of flyway.config

VERSION=$(date +%Y%m%d%H%M%S)
touch "migration/products/V${VERSION}\_\_add_is_available_product.sql"
(replace \_\_ with double underscore in above where)
