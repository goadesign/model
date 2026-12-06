package expr

import (
	"fmt"
	"math"
	"strconv"
)

// NumberStep assigns a step its explicit order or the next highest number.
// The DSL calls it in declaration order for both links and notes.
func (v *DynamicView) NumberStep(explicit string) (string, error) {
	if explicit == "" {
		if v.lastOrder == math.MaxInt {
			return "", fmt.Errorf("cannot assign the next order after %d", v.lastOrder)
		}
		v.lastOrder++
		return strconv.Itoa(v.lastOrder), nil
	}
	order, err := strconv.Atoi(explicit)
	if err != nil || order <= 0 {
		return "", fmt.Errorf("order must be a positive integer, got %q", explicit)
	}
	v.lastOrder = max(v.lastOrder, order)
	return explicit, nil
}
