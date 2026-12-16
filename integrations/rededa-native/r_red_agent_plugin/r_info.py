"""Native metadata for the optional Home and PCB probe."""
from r_constants.common.constants import ProductSecondaryType, ProductType
from r_core import RPluginCategory


class RInfo:
    Name = 'RedEDA_RRedAgentPlugin'
    Version = CompatVersion = '0.1.0'
    Required = False
    Vendor = 'RedAgent'
    Copyright = License = Url = ''
    Category = RPluginCategory.DEMAND
    Supports = [ProductType.HOME | ProductSecondaryType.TOTAL,
                ProductType.RED_PCB | ProductSecondaryType.TOTAL]
    Dependencies = []
    Description = 'RedAgent lifecycle probe'
    Arguments = []

    def metadata(self):
        return {key: getattr(self, key) for key in (
            'Name', 'Version', 'CompatVersion', 'Required', 'Vendor', 'Copyright',
            'License', 'Category', 'Supports', 'Dependencies', 'Description', 'Url', 'Arguments')}
